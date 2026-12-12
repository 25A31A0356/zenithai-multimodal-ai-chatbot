import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Markdown } from '@/components/chat/Markdown';
import { readSSE } from '@/services/api';
import { checkImages } from '@/utils/images';
import { isStrongPassword } from '@/utils/forms';

describe('Markdown (XSS safety + rendering)', () => {
  it('does not render raw HTML or javascript: links', () => {
    const { container } = render(
      <Markdown content={'Hello <img src=x onerror="alert(1)"> <script>alert(2)</script>\n\n[click](javascript:alert(3))'} />,
    );
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    const link = screen.getByText('click').closest('a');
    expect(link?.getAttribute('href') ?? '').not.toMatch(/javascript/i);
  });

  it('renders tables, lists and code blocks with a copy button', () => {
    render(<Markdown content={'| a | b |\n|---|---|\n| 1 | 2 |\n\n- item\n\n```js\nconst x = 1;\n```'} />);
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText('item')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /copy code/i })).toBeInTheDocument();
    expect(screen.getByText('js')).toBeInTheDocument();
  });
});

describe('readSSE', () => {
  it('parses events split across chunks and ignores heartbeats', async () => {
    const chunks = ['event: meta\ndata: {"a":1}\n\n: ping\n\nevent: del', 'ta\ndata: {"text":"Hi"}\n\n'];
    const stream = new ReadableStream({
      start(c) {
        chunks.forEach((s) => c.enqueue(new TextEncoder().encode(s)));
        c.close();
      },
    });
    const events: [string, unknown][] = [];
    await readSSE(new Response(stream), (e, d) => events.push([e, d]));
    expect(events).toEqual([
      ['meta', { a: 1 }],
      ['delta', { text: 'Hi' }],
    ]);
  });
});

describe('client-side checks', () => {
  it('filters unsupported, oversized and too many images', () => {
    const mk = (name: string, type: string, size = 100) => new File([new Uint8Array(size)], name, { type });
    const { accepted, errors } = checkImages(
      [mk('a.png', 'image/png'), mk('b.gif', 'image/gif'), mk('c.jpg', 'image/jpeg', 2 * 1024 * 1024), mk('d.webp', 'image/webp'), mk('e.jpg', 'image/jpeg')],
      [],
      { maxImageMb: 1, maxImagesPerMessage: 2 },
    );
    expect(accepted.map((f) => f.name)).toEqual(['a.png', 'd.webp']);
    expect(errors).toHaveLength(3);
  });

  it('strong password rule matches the server', () => {
    expect(isStrongPassword('Str0ng!Pass')).toBe(true);
    expect(isStrongPassword('weakpass1')).toBe(false);
  });
});
