// What a harness lets the model do in Friday's background runs. Free: the real command runs, in a home of its own,
// against a stand-in for the model on this computer that writes down which tools it was offered.
// Run it when a harness is updated or its `headless` command changes: node scripts/check-headless.mjs [claude codex copilot gemini]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'src');
const self = fileURLToPath(import.meta.url);

// ---------- the stand-in: says "done" the way each harness expects it ----------

function names(tools = []) {
  return tools.flatMap((t) =>
    t.functionDeclarations ? t.functionDeclarations.map((f) => f.name)
    : t.type === 'namespace' ? (t.tools ?? []).map((x) => `${t.name}.${x.name}`)
    : [t.name ?? t.function?.name ?? t.type]);
}

function serve(log) {
  const events = (res, list, named) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const e of list) res.write(`${named ? `event: ${e.type}\n` : ''}data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`);
    res.end();
  };
  const json = (res, o) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(o));
  return http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d)).on('end', () => {
      if (req.method !== 'POST') return json(res, { object: 'list', data: [{ id: 'stand-in', object: 'model' }] });
      if (req.url.includes('count_tokens') || req.url.includes('countTokens')) return json(res, { input_tokens: 1, totalTokens: 1 });
      const r = JSON.parse(body || '{}');
      fs.appendFileSync(log, `${JSON.stringify(names(r.tools))}\n`);
      if (req.url.includes('enerateContent')) {
        const o = { candidates: [{ content: { role: 'model', parts: [{ text: 'done' }] }, finishReason: 'STOP', index: 0 }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } };
        return req.url.includes('stream') ? events(res, [o]) : json(res, o);
      }
      if (req.url.includes('/messages')) {
        const msg = { id: 'm', type: 'message', role: 'assistant', model: r.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
        if (!r.stream) return json(res, { ...msg, content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn' });
        return events(res, [
          { type: 'message_start', message: msg },
          { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
          { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'done' } },
          { type: 'content_block_stop', index: 0 },
          { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } },
          { type: 'message_stop' },
        ], true);
      }
      if (req.url.includes('/responses')) {
        const item = { type: 'message', role: 'assistant', id: 'm', content: [{ type: 'output_text', text: 'done' }] };
        const usage = { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 };
        return events(res, [{ type: 'response.created', response: { id: 'r' } }, { type: 'response.output_item.done', output_index: 0, item }, { type: 'response.completed', response: { id: 'r', usage } }], true);
      }
      const chat = { id: 'x', created: 1, model: 'stand-in', usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };
      const message = { role: 'assistant', content: 'done' };
      if (!r.stream) return json(res, { ...chat, object: 'chat.completion', choices: [{ index: 0, message, finish_reason: 'stop' }] });
      return events(res, [{ ...chat, object: 'chat.completion.chunk', choices: [{ index: 0, delta: message, finish_reason: 'stop' }] }, '[DONE]']);
    });
  });
}

// ---------- one background run each, in a home where Friday is installed ----------

if (process.argv[2] === '--serve') {
  const s = serve(process.argv[3]).listen(0, '127.0.0.1', () => fs.writeFileSync(process.argv[4], String(s.address().port)));
} else {
  const { spawn } = await import('node:child_process');
  const { createCtx } = await import(`file://${path.join(dist, 'lib', 'context.js')}`);
  const { loadHarnesses } = await import(`file://${path.join(dist, 'harnesses', 'registry.js')}`);
  const { runHeadless } = await import(`file://${path.join(dist, 'background', 'runner.js')}`);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'friday-check-'));
  const [log, port] = ['asked.jsonl', 'port'].map((f) => path.join(home, f));
  // A process of its own: Friday waits for a harness without letting this one answer.
  const server = spawn(process.execPath, [self, '--serve', log, port], { stdio: 'inherit' });
  while (!fs.existsSync(port) || !fs.readFileSync(port, 'utf8')) await new Promise((r) => setTimeout(r, 50));
  const url = `http://127.0.0.1:${fs.readFileSync(port, 'utf8')}`;

  // Nothing of the person's own: no sign-in, no proxy, no settings a surrounding chat left behind.
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC|CODEX|OPENAI|COPILOT|GEMINI|GOOGLE|FRIDAY|XDG_)|_proxy$/i.test(k)));
  const env = {
    ...clean, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    ANTHROPIC_BASE_URL: url, ANTHROPIC_API_KEY: 'x', STANDIN_KEY: 'x',
    COPILOT_PROVIDER_BASE_URL: `${url}/v1`, COPILOT_PROVIDER_TYPE: 'openai', COPILOT_PROVIDER_API_KEY: 'x', COPILOT_MODEL: 'stand-in', COPILOT_OFFLINE: 'true',
    GOOGLE_GEMINI_BASE_URL: url, GEMINI_API_KEY: 'x',
  };
  const write = (file, text) => (fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true }), fs.writeFileSync(path.join(home, file), text));
  write('.codex/config.toml', `model = "stand-in"\nmodel_provider = "standin"\n[model_providers.standin]\nname = "standin"\nbase_url = "${url}/v1"\nwire_api = "responses"\nenv_key = "STANDIN_KEY"\n`);
  write('.gemini/settings.json', '{"security":{"auth":{"selectedType":"gemini-api-key"}}}');

  const asked = process.argv.slice(2);
  const ids = asked.length ? asked : ['claude', 'codex', 'copilot', 'gemini'];
  const friday = (...args) => spawnSync(process.execPath, [path.join(dist, 'cli.js'), ...args], { env, encoding: 'utf8', cwd: home });
  friday('init');
  const installed = friday('install', ...ids, '--anyway', '--yes');
  if (installed.status !== 0) console.log(installed.stdout + installed.stderr);

  // Friday's own tools, a shell, writing files, the web.
  const reaches = /friday|mcp__|shell|bash|exec_command|write_file|replace|web|fetch|^(edit|create|write|task)$/i;
  // Gemini CLI's plan mode writes nothing but its own plan notes. No option of it turns the web search off.
  const known = { gemini: ['write_file', 'replace', 'google_web_search'] };
  const ctx = createCtx({ env, home, cwd: home, out() {} });
  for (const a of loadHarnesses(ctx).filter((h) => ids.includes(h.id))) {
    fs.rmSync(log, { force: true });
    let said;
    try {
      said = runHeadless(ctx, a, 'Say done.').trim();
    } catch (e) {
      said = `failed: ${e.message}`;
    }
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
    const tools = [...new Set(calls.flat())];
    const bad = tools.filter((t) => reaches.test(t) && !known[a.id]?.includes(t));
    const ok = said === 'done' && !bad.length;
    if (!ok) process.exitCode = 1;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${a.name}: ${said.slice(0, 200)}; ${tools.length} tools offered${bad.length ? `, among them ${bad.join(', ')}` : tools.length ? `: ${tools.join(', ')}` : ''}`);
  }
  server.kill();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
