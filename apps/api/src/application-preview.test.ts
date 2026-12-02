import { expect, it } from 'vitest';
import { renderStaticPreview } from './application-preview.ts';

it('renders repository HTML and local styles while dropping active and network-facing content', async () => {
  const reads: string[] = [];
  const report = await renderStaticPreview('abc', 'site/index.html', `
    <meta http-equiv="refresh" content="0;url=https://example.com">
    <base href="https://example.com"><link rel="stylesheet" href="./theme.css">
    <link rel="stylesheet" href="../../outside.css"><link rel="stylesheet" href="https://example.com/x.css">
    <body class="site"><h1 onclick="throw 1">Actual page</h1><a href="https://example.com">Read more</a>
      <script src="/src/main.ts"></script><iframe src="/api/projects"></iframe><form action="/secret"><input value="test"></form>
    </body>`, async path => {
      reads.push(path);
      return 'h1 { color: #242424; }';
    });
  expect(reads).toEqual(['site/theme.css']);
  expect(report.document).toContain('<h1>Actual page</h1>');
  expect(report.document).toContain('<style>h1 { color: #242424; }</style>');
  expect(report.document).toContain("default-src 'none'; script-src 'none'");
  expect(report.document).not.toMatch(/https:\/\/example\.com|onclick=|<script|<iframe|action=/);
  expect(report.limitations).toHaveLength(4);
});
