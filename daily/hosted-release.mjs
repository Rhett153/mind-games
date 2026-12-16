import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Script} from 'node:vm';
import {embeddedEditions, embedEditions, loadEditions} from './editions.mjs';

const DAY = 86_400_000;
const ALBERTA_OFFSET = 21_600_000;
const [input = 'index.html', output = 'index.html', fixtureFolder, dateOverride] = process.argv.slice(2);
const today = dateOverride ?? new Date(Date.now() - ALBERTA_OFFSET).toISOString().slice(0, 10);
const dayAt = time => new Date(time).toISOString().slice(0, 10);
const start = Date.parse(today);
assert.equal(dayAt(start), today);
assert.ok(!dateOverride || fixtureFolder, 'Date overrides are for offline verification only.');

const page = readFileSync(input, 'utf8');
const existing = embeddedEditions(page);
const dates = Array.from({length: 4}, (_, index) => dayAt(start + index * DAY));
const prompt = 'Author one original Mind Games Daily for the requested date. Return only a JSON object ' +
  'with the requested date and the given card types in order, using the example schema with ' +
  'modes easy,easy,medium,medium,hard,hard,hard. The easy quiz has one multiple choice question and one ' +
  'true/false statement. The hard quiz has the same format with more reasoning. Same Answer has three ' +
  'independent short clues pointing to one common word. Each Category & Wager has all eleven categories ' +
  'from the example, a new self-contained question per category, exactly four options including one ' +
  'acceptable answer, common acceptable text variants separated by |, and a concise explanation. ' +
  'The game compares options after lowercasing, removing accents, and removing all characters except ' +
  'letters a–z and digits. All four normalized options must be nonempty and pairwise distinct. ' +
  'Use different words or clearly different whole numbers with consistent units. Make ' +
  'the second wager harder. Crosswords have one five-letter Across and two five-letter Down answers. ' +
  'Across letter 2 matches first Down letter 3; Across letter 4 matches second Down letter 3. Use only ' +
  'common unambiguous words, with down clues that match the exact inflections. Secret Code has three ' +
  'distinct digits 1–9 and no given digits. A Sudoku has four four-digit strings with 0 as a blank ' +
  'and exactly one solution. A Chess Tactic must have exactly one legal White setup move that ' +
  'forces mate in one after every legal Black reply, with no mate already available on move one. ' +
  'Use the format examples for these two card types when requested. Keep trivia defensible using stable facts or explicitly ' +
  'stated rules and quantities. Avoid recent questions, repeating clue patterns, and HTML.';

async function draft(day, catalog, validationFeedback) {
  if (fixtureFolder) return JSON.parse(readFileSync(join(fixtureFolder, day + '.json'), 'utf8'));
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw Error('Hosted authoring requires the repository secret OPENAI_API_KEY.');
  const recent = Object.entries(catalog).filter(([date]) => date >= dayAt(Date.parse(day) - 30 * DAY)).sort();
  const example = recent.at(-1)?.[1] ?? Object.values(catalog).at(-1);
  const cycle = (Date.parse(day) / DAY) % 8;
  const types = [0, 4, 5, 6, cycle === 0 || cycle === 4 ? 8 : 0, 5, cycle === 2 || cycle === 6 ? 14 : 12];
  const formatExamples = Object.fromEntries([8, 14].map(type => [
    type, Object.values(catalog).flatMap(({cards}) => cards).find(card => card.type === type)
  ]));
  assert.ok(example, 'The public catalog must contain a format example.');
  const prompts = recent.map(([date, {cards}]) => [date, cards.map(({type, data}) => {
    if (type === 5) return Object.values(data).map(question => question.question);
    if (type === 6) return [data.across[0], ...data.down.map(([clue]) => clue)];
    if (type === 0) return [data[0], data[3]];
    return data;
  })]);
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {authorization: 'Bearer ' + key, 'content-type': 'application/json'},
    body: JSON.stringify({
      model: process.env.MIND_GAMES_MODEL || 'gpt-6.1-terra',
      store: false,
      input: [{role:'developer',content:prompt},{role:'user',content:JSON.stringify({date:day, types, example, formatExamples, recent:prompts, validationFeedback})}],
      text: {format:{type:'json_object'}},
      max_output_tokens: 10_000,
    }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!response.ok) {
    const details = await response.json().catch(() => null);
    const code = details?.error?.code;
    const knownCodes = [
      'insufficient_quota', 'rate_limit_exceeded', 'slow_down', 'credit_balance_exhausted',
      'organization_spend_limit_exceeded', 'project_spend_limit_exceeded',
      'api_key_spend_limit_exceeded', 'organization_usage_limit_exceeded',
      'model_not_found', 'invalid_api_key',
    ];
    const reason = knownCodes.includes(code)
      ? ' (' + code + ')' : '';
    throw Error('Daily authoring service returned HTTP ' + response.status + reason + '.');
  }
  const result = await response.json();
  assert.equal(result.status, 'completed', 'The authoring response was incomplete.');
  const json = result.output.flatMap(item => item.content ?? [])
    .filter(part => part.type === 'output_text').map(part => part.text).join('');
  assert.ok(json && json.length < 36_000, 'The authoring response had an unexpected size.');
  const edition = JSON.parse(json);
  assert.deepEqual(edition.cards.map(card => card.type), types, 'The generated cards did not match the requested formats.');
  return edition;
}

const folder = mkdtempSync(join(tmpdir(), 'mind-games-editions-'));
try {
  const catalog = {...existing};
  for (const [date, data] of Object.entries(existing)) {
    assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
    writeFileSync(join(folder, date + '.json'), JSON.stringify({date, ...data}));
  }
  for (const date of dates.filter(date => !existing[date])) {
    let validationFeedback;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const edition = await draft(date, catalog, validationFeedback);
      try {
        assert.equal(edition.date, date);
        const candidate = JSON.stringify(edition.cards);
        assert.ok(candidate.length < 36_000 && !/[<>]/.test(candidate), 'Unexpected text in generated cards.');
        writeFileSync(join(folder, date + '.json'), JSON.stringify({date, cards: edition.cards}));
        catalog[date] = loadEditions(folder)[date];
        break;
      } catch (error) {
        if (fixtureFolder || attempt === 3 || error.code === 'ENOSPC' || error.code === 'EACCES') throw error;
        validationFeedback = error.message.slice(0, 500);
        console.log('Regenerating ' + date + ' after validation rejected draft ' + attempt + '.');
      }
    }
  }
  const validated = loadEditions(folder);
  for (const date of dates) assert.equal(validated[date]?.cards.length, 7, 'Missing release coverage for ' + date);
  const clean = embedEditions(page, validated).replace(/<meta name="mind-games-build" content="[a-f0-9]{64}">\n/, '');
  const js = clean.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(js, 'The game script is missing.');
  new Script(js);
  const dateRule = js.match(/^\s*const todayDaily = .*;$/m)?.[0];
  assert.ok(dateRule, 'The midnight release gate is missing.');
  const todayDaily = new Script(dateRule + '\ntodayDaily').runInNewContext();
  for (const date of dates) {
    const midnight = Date.parse(date) + ALBERTA_OFFSET;
    assert.equal(todayDaily(new Date(midnight)), date);
    assert.equal(todayDaily(new Date(midnight - 1)), dayAt(Date.parse(date) - DAY));
  }
  const marker = createHash('sha256').update(clean).digest('hex');
  assert.ok(clean.includes('</head>'));
  writeFileSync(output, clean.replace('</head>', '<meta name="mind-games-build" content="' + marker + '">\n</head>'));
  console.log('Validated seven puzzles per date through ' + dates.at(-1) + '. Build ' + marker);
} finally {
  rmSync(folder, {recursive: true, force: true});
}
