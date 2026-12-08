import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MarkdownView } from './MarkdownView';

describe('MarkdownView', () => {
  it('renders headings, emphasis, lists and fenced code', () => {
    const { container } = render(
      <MarkdownView content={'# Title\n\n## Section\n\n- **bold** item\n- `code` item\n\n```ts\nconst x = 1;\n```'} />,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Title');
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Section');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('bold').tagName).toBe('STRONG');
    expect(screen.getByText('code').tagName).toBe('CODE');
    expect(container.querySelector('pre')?.textContent).toContain('const x = 1;');
  });

  it('treats raw HTML as text instead of injecting it', () => {
    const { container } = render(<MarkdownView content={'<script>alert(1)</script>\n<img src=x onerror=alert(1)>'} />);
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('<script>alert(1)</script>')).toBeInTheDocument();
  });
});
