// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Each rule stands for a way work was lost or a failure was shown as "nothing here". They read the source, because
 * the mistake is easy to write again in a new file that no behaviour test covers yet.
 */
const root = path.resolve(__dirname, '../../..');
const sources = (folder: string) => (readdirSync(path.join(root, folder), { recursive: true }) as string[])
  .filter(file => /\.tsx?$/.test(file) && !file.startsWith('tests') && !file.endsWith('.d.ts'))
  .map(file => ({ file: path.join(folder, file), text: readFileSync(path.join(root, folder, file), 'utf8') }));
const src = sources('src');
const read = (file: string) => src.find(item => item.file === file)!.text;
const matching = (pattern: RegExp) => src.filter(({ text }) => pattern.test(text)).map(({ file }) => file);

/** Every `get…` function in a data module, with its body. */
function readers(text: string) {
  const starts = [...text.matchAll(/^export (?:async )?function (\w+)|^export const (\w+) = /gm)];
  return starts.map((match, index) => ({ name: match[1] || match[2], body: text.slice(match.index, starts[index + 1]?.index) }))
    .filter(({ name }) => /^(get|search|load|find)/.test(name));
}

describe('saving', () => {
  it('compares with what the form opened with, never with a cached copy that can be dropped after 30 minutes', () => {
    expect(matching(/\.getQueryData\(/)).toEqual([]);
  });

  it('keeps the exam save token a requirement on the server', () => {
    const service = readFileSync(path.join(root, 'backend/services/exam_workspace.py'), 'utf8');
    expect(service).toContain('if not payload.save_token or payload.save_token != save_token(exam, rows):');
  });
});

describe('leaving', () => {
  it('uses the desktop history that asks before leaving', () => {
    expect(matching(/createMemoryHistory/)).toEqual([]);
    expect(read('src/routes/router.tsx')).toContain('createDesktopHistory(');
  });

  it('keeps the sign-in window where its password field can work', () => {
    expect(read('src/App.tsx')).not.toContain('<SignInAgainHost');
    expect(read('src/routes/__root.tsx')).toMatch(/<UserProvider>[\s\S]*<SignInAgainHost \/>[\s\S]*<\/UserProvider>/);
  });
});

describe('links', () => {
  it('lead to a page that exists: an unknown /clients/… address opens as a broken client file', () => {
    const routes = new Set([...read('src/routes/routes.tsx').matchAll(/^  +path: "([^"]+)"/gm)].map(match => match[1]));
    // "new" is a value the record pages understand. FamiliesPage is not reachable: families are shown inside the clients page.
    const used = src.filter(({ file }) => file !== 'src/pages/FamiliesPage.tsx')
      .flatMap(({ file, text }) => [...text.matchAll(/\bto(?:=\{?|: ?)["'](\/[^"'?]*)["']/g)].map(match => ({ file, to: match[1] })));
    expect(used.length).toBeGreaterThan(50);
    expect(used.filter(({ to }) => !routes.has(to) && !to.endsWith('/new'))).toEqual([]);
  });
});

describe('reading', () => {
  it('reports a failed read instead of returning an empty list or a missing record', () => {
    const swallowed = src.filter(({ file }) => file.startsWith('src/lib/db/')).flatMap(({ file, text }) => readers(text)
      .filter(({ body }) => /apiClient\./.test(body) && /catch|\.error/.test(body) && /return (\[\]|null|undefined|\{ ?items: \[\])/.test(body.replace(/^\s*if \(!\w+\) return .*$/gm, '')))
      .map(({ name }) => `${path.basename(file)} ${name}`));
    expect(swallowed).toEqual([]);
  });
});
