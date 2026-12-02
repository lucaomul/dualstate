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
  expect(report.limitations).toEqual(expect.arrayContaining([
    expect.stringContaining('JavaScript'), expect.stringContaining('stylesheet'), expect.stringContaining('embedded content'),
  ]));
});

it('embeds only bounded raster images from the authorized snapshot', async () => {
  const logo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC', 'base64');
  const requested: string[] = [];
  const preview = await renderStaticPreview('abc', 'site/index.html', `
    <img src="./logo.png" alt="Project logo" srcset="https://example.com/image.png 2x" onload="throw 1">
    <img src="/assets/not-really.jpg" alt="Invalid logo">
    <img src="https://example.com/image.png" alt="External image">
    <img src="../../private.png" alt="Outside image">
    <img src="data:image/svg+xml,BAD" alt="Unsafe image">
  `, async () => undefined, async paths => {
    requested.push(...paths);
    return new Map(paths.map(path => [path, logo]));
  });
  expect(requested).toEqual(['site/logo.png', 'assets/not-really.jpg']);
  expect(preview.document).toContain('<img src="data:image/png;base64,' + logo.toString('base64') + '" alt="Project logo">');
  expect(preview.document).not.toMatch(/https:\/\/example\.com|onload=|srcset=|data:image\/svg/);
  expect(preview.document).toContain('<span>Invalid logo</span>');
  expect(preview.document).toContain("img-src data:");
});
