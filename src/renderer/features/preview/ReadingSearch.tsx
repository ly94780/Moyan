import { useEffect, useRef, useState, type RefObject } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import styles from '../../styles/App.module.css';

// Keep offsets into the rendered text so a match may span emphasis or syntax highlighting.
function indexArticle(article: HTMLElement) {
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
  const spans: { node: Text; start: number }[] = [];
  const text: string[] = [];
  let length = 0;
  let previousBlock: Element | null = null;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const parent = node.parentElement;
    if (!node.length || !parent || parent.closest('button')) continue;
    const block = parent.closest('p,li,pre,td,th,h1,h2,h3,h4,h5,h6,blockquote') ?? article;
    if (block !== previousBlock) {
      text.push('\n');
      length++;
      previousBlock = block;
    }
    spans.push({ node, start: length });
    text.push(node.data);
    length += node.length;
  }
  function locate(offset: number) {
    let lo = 0;
    let hi = spans.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (spans[mid].start <= offset) lo = mid;
      else hi = mid;
    }
    return spans[lo];
  }
  return {
    text: text.join(''),
    range(start: number, length: number) {
      const first = locate(start);
      const last = locate(start + length - 1);
      const range = document.createRange();
      range.setStart(first.node, start - first.start);
      range.setEnd(last.node, start + length - last.start);
      return range;
    },
  };
}

interface Props {
  scroll: RefObject<HTMLDivElement | null>;
  input: RefObject<HTMLInputElement | null>;
  html: string;
  onClose(): void;
}
export function ReadingSearch({ scroll, input, html, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const index = useRef<ReturnType<typeof indexArticle> | null>(null);
  const [result, setResult] = useState({ query: '', offsets: [] as number[] });
  const matches = result.offsets;
  useEffect(() => {
    index.current = null;
  }, [html]);
  useEffect(() => {
    setActive(0);
    setResult({ query, offsets: [] });
    const article = scroll.current?.querySelector('article');
    if (!article || !query) return;
    const timer = setTimeout(() => {
      index.current ??= indexArticle(article);
      const literal = query.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, '\\$&');
      setResult({
        query,
        offsets: Array.from(
          index.current.text.matchAll(new RegExp(literal, 'giu')),
          (m) => m.index,
        ),
      });
    }, 90);
    return () => clearTimeout(timer);
  }, [query, html, scroll]);
  useEffect(() => {
    const pane = scroll.current;
    if (!pane || !index.current || query !== result.query || matches[active] === undefined) return;
    const range = index.current.range(matches[active], query.length);
    CSS.highlights.set('moyan-find', new Highlight(range));
    const rect = range.getBoundingClientRect();
    const bounds = pane.getBoundingClientRect();
    if (rect.top < bounds.top || rect.bottom > bounds.bottom)
      pane.scrollBy({ top: rect.top - bounds.top - pane.clientHeight / 3, behavior: 'instant' });
    return () => {
      CSS.highlights.delete('moyan-find');
    };
  }, [active, matches, scroll, query, result.query]);
  useEffect(() => {
    input.current?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [input, onClose]);
  const step = (delta: number) => {
    if (matches.length) setActive((i) => (i + delta + matches.length) % matches.length);
  };
  return (
    <div className={styles.readSearch} role="search" aria-label="阅读查找">
      <input
        ref={input}
        aria-label="查找正文"
        placeholder="查找正文"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          }
        }}
      />
      <span aria-live="polite">
        {query && (matches.length ? `${active + 1} / ${matches.length}` : '无匹配')}
      </span>
      <button
        disabled={!matches.length}
        aria-label="上一处"
        title="上一处 Shift+Enter"
        onClick={() => step(-1)}
      >
        <ChevronUp size={15} />
      </button>
      <button
        disabled={!matches.length}
        aria-label="下一处"
        title="下一处 Enter"
        onClick={() => step(1)}
      >
        <ChevronDown size={15} />
      </button>
      <button aria-label="关闭阅读查找" title="关闭 Esc" onClick={onClose}>
        <X size={15} />
      </button>
    </div>
  );
}
