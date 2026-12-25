"""Read Claude Code usage logs and write one stats.json for the tokentally mod.

Usage: python aggregate.py <out.json> [logs_root]

Reads every *.jsonl under <logs_root> (default: ~/.claude/projects, or
$CLAUDE_CONFIG_DIR/projects). Nothing is sent anywhere; the file stays on disk.

Rules:
- Tokens: assistant records, deduplicated by message.id (the highest output count wins),
  '<synthetic>' dropped. Total = input + cache write + cache read + output.
  Advisor iterations (usage.iterations with a type other than 'message') are not in the top-level
  usage; they are added on top and counted under their own model.
- Messages: user records with origin.kind == 'human', deduplicated by uuid.
- Days: local time. An active day has at least one assistant reply.
- Project: the last folder of the record's working directory.
- Cost: estimated at Anthropic API list prices (PRICES, USD per million tokens), per request. Cache
  writes are split into 5-minute and 1-hour writes from usage.cache_creation; an unsplit
  remainder counts as 1-hour. Haiku prompts over 100K tokens use the long-prompt rate. Opus 5.6 and 5.5
  fast mode (usage.speed == 'fast') uses the fast rates.
- Footprint: a rough model, not a measurement. Anthropic publishes no per-token energy figures.
  Energy per million tokens by token type for an Opus-class model, scaled for smaller models, then
  turned into carbon and water with three scenarios (low / central / high).
"""
import collections
import glob
import json
import os
import sys
from datetime import datetime, timedelta

OUT = sys.argv[1]
CONFIG = os.environ.get('CLAUDE_CONFIG_DIR') or os.path.join(os.path.expanduser('~'), '.claude')
ROOT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(CONFIG, 'projects')

MODEL_NAMES = {'claude-opus-5-6': 'Opus 5.6', 'claude-sonnet-5-6': 'Sonnet 5.6',
               'claude-opus-5-5': 'Opus 5.5', 'claude-sonnet-5-5': 'Sonnet 5.5',
               'claude-haiku-5-5': 'Haiku 5.5', 'claude-opus-4-8': 'Opus 4.8', 'claude-fable-5-2': 'Fable 5.2',
               'claude-fable-5-1': 'Fable 5.1', 'claude-fable-5': 'Fable 5', 'claude-mythos-5': 'Mythos 5'}

# USD per million tokens: input, output, 5-minute cache write, 1-hour cache write, cache read
PRICES = {
    'claude-fable-5-2':  {'in': 8.00, 'out': 40.00, 'w5m': 10.00, 'w1h': 16.00, 'read': 0.20},
    'claude-fable-5-1':  {'in': 10.00, 'out': 50.00, 'w5m': 12.50, 'w1h': 20.00, 'read': 0.25},
    'claude-fable-5':    {'in': 10.00, 'out': 50.00, 'w5m': 12.50, 'w1h': 20.00, 'read': 1.00},
    'claude-mythos-5':   {'in': 10.00, 'out': 50.00, 'w5m': 12.50, 'w1h': 20.00, 'read': 1.00},
    'claude-opus-5-6':   {'in': 4.00, 'out': 20.00, 'w5m': 5.00,  'w1h': 8.00, 'read': 0.20},
    'claude-sonnet-5-6': {'in': 2.00, 'out': 10.00, 'w5m': 2.50,  'w1h': 4.00, 'read': 0.10},
    'claude-opus-5-5':   {'in': 4.00, 'out': 20.00, 'w5m': 5.00,  'w1h': 8.00, 'read': 0.20},
    'claude-sonnet-5-5': {'in': 2.00, 'out': 10.00, 'w5m': 2.50,  'w1h': 4.00, 'read': 0.10},
    'claude-opus-4-8':   {'in': 5.00, 'out': 25.00, 'w5m': 6.25,  'w1h': 10.00, 'read': 0.50},
    'claude-haiku-5-5':  {'in': 0.10, 'out': 0.50,  'w5m': 0.125, 'w1h': 0.20, 'read': 0.01},
}
HAIKU_LONG = {'in': 0.50, 'out': 2.50, 'w5m': 0.625, 'w1h': 1.00, 'read': 0.05}
OPUS_FAST = {'in': 8.00, 'out': 40.00, 'w5m': 10.00, 'w1h': 16.00, 'read': 0.40}

# Wh per million tokens for an Opus-class model, including datacenter overhead.
ENERGY_WH_PER_MTOK = {'input': 100.0, 'cache_write': 100.0, 'cache_read': 5.0, 'output': 500.0}
# Fable and Mythos are larger than Opus; 2.0 is an assumption in proportion to their price.
MODEL_SCALE = {'claude-fable-5-2': 2.0, 'claude-fable-5-1': 2.0, 'claude-fable-5': 2.0, 'claude-mythos-5': 2.0,
               'claude-opus-5-6': 1.0, 'claude-sonnet-5-6': 0.4,
               'claude-opus-5-5': 1.0, 'claude-sonnet-5-5': 0.4, 'claude-opus-4-8': 1.0, 'claude-haiku-5-5': 0.1}
# scenario: (energy multiplier, kg CO2e per kWh, litres of water per kWh)
SCENARIOS = {'low': (0.3, 0.125, 1.1), 'central': (1.0, 0.35, 2.0), 'high': (4.0, 0.5, 4.0)}

KEYS = ('input', 'cache_write', 'cache_read', 'output')
CKEYS = ('c_input', 'c_cache_write', 'c_cache_read', 'c_output')
unpriced = collections.Counter()


def local_day(ts):
    return datetime.fromisoformat(ts.replace('Z', '+00:00')).astimezone().date()


def project_of(cwd):
    if not cwd:
        return 'Unknown'
    p = cwd.replace('\\', '/').rstrip('/')
    return p.rsplit('/', 1)[-1] or p or 'Unknown'


def cost_of(model, u, speed=None):
    p = PRICES.get(model)
    inp = u.get('input_tokens') or 0
    cw = u.get('cache_creation_input_tokens') or 0
    cr = u.get('cache_read_input_tokens') or 0
    out = u.get('output_tokens') or 0
    if p is None:
        unpriced[model] += inp + cw + cr + out
        return {k: 0.0 for k in CKEYS}
    if model == 'claude-haiku-5-5' and inp + cw + cr > 100_000:
        p = HAIKU_LONG
    if model in ('claude-opus-5-6', 'claude-opus-5-5') and speed == 'fast':
        p = OPUS_FAST
    cc = u.get('cache_creation') or {}
    w5 = min(cc.get('ephemeral_5m_input_tokens') or 0, cw)
    w1 = cw - w5
    m = 1_000_000
    return {'c_input': inp * p['in'] / m, 'c_cache_write': (w5 * p['w5m'] + w1 * p['w1h']) / m,
            'c_cache_read': cr * p['read'] / m, 'c_output': out * p['out'] / m}


def energy_of(model, vals):
    scale = MODEL_SCALE.get(model, 1.0)
    return scale * sum(vals[k] * ENERGY_WH_PER_MTOK[k] for k in ENERGY_WH_PER_MTOK) / 1_000_000


def carbon_kg(wh, sc='central'):
    mult, ci, _ = SCENARIOS[sc]
    return wh * mult / 1000 * ci


def water_l(wh, sc='central'):
    mult, _, wl = SCENARIOS[sc]
    return wh * mult / 1000 * wl


asst = {}
humans = {}
files = 0
for f in glob.glob(os.path.join(ROOT, '**', '*.jsonl'), recursive=True):
    files += 1
    with open(f, encoding='utf-8', errors='replace') as fh:
        for line in fh:
            if '"type":"assistant"' not in line and '"type":"user"' not in line:
                continue
            try:
                d = json.loads(line)
            except Exception:
                continue
            ts = d.get('timestamp')
            if not ts:
                continue
            t = d.get('type')
            if t == 'user':
                if (d.get('origin') or {}).get('kind') == 'human':
                    humans.setdefault(d.get('uuid'), local_day(ts))
            elif t == 'assistant':
                m = d.get('message') or {}
                model = m.get('model')
                if not model or model == '<synthetic>':
                    continue
                u = m.get('usage') or {}
                mid = m.get('id') or d.get('requestId') or d.get('uuid')
                rec = {
                    'ts': ts, 'day': local_day(ts), 'model': model, 'project': project_of(d.get('cwd')),
                    'sidechain': bool(d.get('isSidechain')),
                    'input': u.get('input_tokens') or 0,
                    'cache_write': u.get('cache_creation_input_tokens') or 0,
                    'cache_read': u.get('cache_read_input_tokens') or 0,
                    'output': u.get('output_tokens') or 0,
                    'cost': cost_of(model, u, u.get('speed')),
                    'extra': [it for it in (u.get('iterations') or []) if it.get('type') != 'message'],
                }
                old = asst.get(mid)
                if old is None or rec['output'] > old['output']:
                    asst[mid] = rec


def zero():
    return {k: 0 for k in KEYS} | {k: 0.0 for k in CKEYS} | {'replies': 0, 'energy_wh': 0.0}


by_day, by_model, by_project = (collections.defaultdict(zero) for _ in range(3))
by_day_model = collections.defaultdict(lambda: collections.defaultdict(int))
total = zero()
subagent_tokens = 0


def add(rows, vals, replies, cost, energy):
    for row in rows:
        for k in KEYS:
            row[k] += vals[k]
        for k in CKEYS:
            row[k] += cost[k]
        row['replies'] += replies
        row['energy_wh'] += energy


for rec in asst.values():
    name = MODEL_NAMES.get(rec['model'], rec['model'])
    vals = {k: rec[k] for k in KEYS}
    add([by_day[rec['day']], by_model[name], by_project[rec['project']], total], vals, 1, rec['cost'],
        energy_of(rec['model'], vals))
    by_day_model[rec['day']][name] += sum(vals.values())
    if rec['sidechain']:
        subagent_tokens += sum(vals.values())
    for it in rec['extra']:
        xname = MODEL_NAMES.get(it.get('model'), it.get('model') or 'unknown')
        if it.get('type') == 'advisor_message':
            xname += ' (advisor)'
        xv = {'input': it.get('input_tokens') or 0, 'cache_write': it.get('cache_creation_input_tokens') or 0,
              'cache_read': it.get('cache_read_input_tokens') or 0, 'output': it.get('output_tokens') or 0}
        xc = cost_of(it.get('model'), it)
        add([by_day[rec['day']], by_model[xname], by_project[rec['project']], total], xv, 0, xc,
            energy_of(it.get('model'), xv))
        by_day_model[rec['day']][xname] += sum(xv.values())

msgs_by_day = collections.Counter(humans.values())

# Tokens in 5-minute slots over the last 24 hours, for the bar's "last 24hrs". The bar drops
# slots as they age, so the figure stays honest between updates.
since = datetime.now().astimezone().timestamp() - 86400
slots = collections.Counter()
for rec in asst.values():
    when = datetime.fromisoformat(rec['ts'].replace('Z', '+00:00')).timestamp()
    if when < since:
        continue
    extra = sum(it.get(k) or 0 for it in rec['extra'] for k in (
        'input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens'))
    slots[int(when // 300) * 300] += sum(rec[k] for k in KEYS) + extra


def tot(r):
    return sum(r[k] for k in KEYS)


def usd(r):
    return round(sum(r[k] for k in CKEYS), 4)


today = datetime.now().astimezone().date()
all_days = set(by_day) | set(msgs_by_day)
if not all_days:
    all_days = {today}
first = min(all_days)

days = []
d = first
while d <= today:
    r = by_day.get(d)
    days.append({
        'date': d.isoformat(), 'tokens': tot(r) if r else 0,
        'replies': r['replies'] if r else 0, 'messages': msgs_by_day.get(d, 0),
        'cost_usd': usd(r) if r else 0.0,
        'co2_kg': round(carbon_kg(r['energy_wh']), 5) if r else 0.0,
        'water_l': round(water_l(r['energy_wh']), 4) if r else 0.0,
        'models': dict(by_day_model.get(d, {})),
    })
    d += timedelta(days=1)

active = sorted(dd for dd, r in by_day.items() if r['replies'] > 0)
active_set = set(active)
longest, run, prev = 0, 0, None
for dd in active:
    run = run + 1 if prev and dd - prev == timedelta(days=1) else 1
    longest = max(longest, run)
    prev = dd
cur = 0
cursor = today if today in active_set else today - timedelta(days=1)
while cursor in active_set:
    cur += 1
    cursor -= timedelta(days=1)


def rows(dct):
    out = [{'name': k, 'tokens': tot(v), 'replies': v['replies'], 'output': v['output'],
            'cost_usd': usd(v), 'co2_kg': round(carbon_kg(v['energy_wh']), 5),
            'water_l': round(water_l(v['energy_wh']), 4)} for k, v in dct.items()]
    return sorted(out, key=lambda x: -x['tokens'])


summary = {
    'tokens': tot(total), **{k: total[k] for k in KEYS}, 'replies': total['replies'],
    'messages': len(humans), 'active_days': len(active), 'span_days': (today - first).days + 1,
    'current_streak': cur, 'longest_streak': longest, 'subagent_tokens': subagent_tokens,
    'cost_usd': usd(total), **{'cost_' + k[2:]: round(total[k], 4) for k in CKEYS},
    'energy_kwh': round(total['energy_wh'] / 1000, 3),
    'co2_kg': round(carbon_kg(total['energy_wh']), 3),
    'co2_kg_low': round(carbon_kg(total['energy_wh'], 'low'), 3),
    'co2_kg_high': round(carbon_kg(total['energy_wh'], 'high'), 3),
    'water_l': round(water_l(total['energy_wh']), 2),
    'water_l_low': round(water_l(total['energy_wh'], 'low'), 3),
    'water_l_high': round(water_l(total['energy_wh'], 'high'), 3),
    'unpriced_tokens': sum(unpriced.values()),
    'first_day': first.isoformat(), 'today': today.isoformat(),
}
data = {
    'generated': datetime.now().astimezone().isoformat(timespec='minutes'),
    'files_scanned': files, 'summary': summary,
    'days': days, 'models': rows(by_model), 'projects': rows(by_project),
    'recent': sorted(slots.items()),
}

# Consistency checks: every breakdown must add up to the grand total.
T = summary['tokens']
assert sum(x['tokens'] for x in days) == T, 'days != total'
assert sum(x['tokens'] for x in data['models']) == T, 'models != total'
assert sum(x['tokens'] for x in data['projects']) == T, 'projects != total'
assert sum(x['messages'] for x in days) == summary['messages'], 'messages mismatch'

os.makedirs(os.path.dirname(os.path.abspath(OUT)), exist_ok=True)
with open(OUT, 'w', encoding='utf-8') as fh:
    json.dump(data, fh)
print('ok', files, 'files', T, 'tokens')
