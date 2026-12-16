import fs from 'fs';
import path from 'path';

import { isHitCode } from '@/lib/hits/planner';

/**
 * The web fallback for hit links (site/h/index.html, docs/specs/hits.md section 7). The site
 * has no public Supabase config, so the page must load nothing and show no hit data.
 */
const SITE = path.join(__dirname, '..', '..', '..', '..', '..', 'site');
const page = fs.readFileSync(path.join(SITE, 'h', 'index.html'), 'utf8');
const notFound = fs.readFileSync(path.join(SITE, '404.html'), 'utf8');

function runPage(pathname: string, search = ''): { href: string; openShown: boolean; badShown: boolean } {
  const script = /<script>([\s\S]*?)<\/script>/.exec(page)![1];
  const nodes: Record<string, { hidden: boolean; href?: string; setAttribute(k: string, v: string): void }> = {};
  for (const id of ['open-link', 'open-app', 'bad-code']) {
    nodes[id] = {
      hidden: true,
      setAttribute(k, v) {
        if (k === 'href') this.href = v;
      },
    };
  }
  const document = { getElementById: (id: string) => nodes[id] };
  new Function('location', 'document', 'URLSearchParams', script)({ pathname, search }, document, URLSearchParams);
  return { href: nodes['open-link'].href ?? '/', openShown: !nodes['open-app'].hidden, badShown: !nodes['bad-code'].hidden };
}

describe('hit link web page', () => {
  it('reads the code from the path or the query and links into the app', () => {
    expect(runPage('/h/Xq7k2mWp9rTa')).toEqual({ href: 'paume://h/Xq7k2mWp9rTa', openShown: true, badShown: false });
    expect(runPage('/h/', '?code=Xq7k2mWp9rTa').href).toBe('paume://h/Xq7k2mWp9rTa');
  });

  it('never puts a malformed code into a link', () => {
    expect(runPage('/h/', '?code=javascript:alert(1)')).toEqual({ href: '/', openShown: false, badShown: true });
    expect(runPage('/h/')).toEqual({ href: '/', openShown: false, badShown: false });
  });

  it('uses the same code shape as the app and loads no data', () => {
    expect(page).toContain('/^[a-km-np-zA-HJ-NP-Z2-9]{12}$/');
    expect(isHitCode('Xq7k2mWp9rTa')).toBe(true);
    expect(/<script>([\s\S]*?)<\/script>/.exec(page)![1]).not.toMatch(/fetch|XMLHttpRequest|supabase|apikey|import/i);
    expect(page).not.toMatch(/<script[^>]+src=|<link[^>]+rel="preconnect"/);
    expect(page).not.toContain('\u2014');
  });

  it('404.html sends /h/<code> to the hit page', () => {
    const script = /<script>([\s\S]*?)<\/script>/.exec(notFound)![1];
    const replace = jest.fn();
    new Function('location', script)({ pathname: '/h/Xq7k2mWp9rTa', replace });
    expect(replace).toHaveBeenCalledWith('/h/?code=Xq7k2mWp9rTa');
    replace.mockClear();
    new Function('location', script)({ pathname: '/privacy/old', replace });
    expect(replace).not.toHaveBeenCalled();
  });
});
