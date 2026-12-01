import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Heading } from './markdown';
import styles from '../../styles/App.module.css';

interface Props {
  headings: Heading[];
  scroll: RefObject<HTMLDivElement | null>;
  reading: boolean;
  onJump(id: string): void;
}
export function Outline({ headings, scroll, reading, onJump }: Props) {
  const [active, setActive] = useState('');
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const pane = scroll.current;
    const article = pane?.querySelector('article');
    if (!reading || !pane || !article || !headings.length) {
      setActive('');
      return;
    }
    const sections = Array.from(
      article.querySelectorAll<HTMLElement>('h1[id],h2[id],h3[id],h4[id],h5[id],h6[id]'),
    );
    let frame = 0;
    const update = () => {
      frame = 0;
      const threshold = pane.getBoundingClientRect().top + 32;
      let lo = 0;
      let hi = sections.length;
      if (pane.scrollTop > 0 && pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 1)
        lo = sections.length - 1;
      else
        while (lo + 1 < hi) {
          const mid = (lo + hi) >>> 1;
          if (sections[mid].getBoundingClientRect().top <= threshold) lo = mid;
          else hi = mid;
        }
      setActive(sections[lo]?.id ?? '');
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    const resize = new ResizeObserver(schedule);
    resize.observe(pane);
    resize.observe(article);
    pane.addEventListener('scroll', schedule, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      pane.removeEventListener('scroll', schedule);
    };
  }, [headings, reading, scroll]);
  useEffect(() => {
    nav.current?.querySelector('[aria-current="location"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  return (
    <nav ref={nav} aria-label="文章目录">
      {headings.length ? (
        headings.map((heading) => (
          <button
            key={heading.id}
            aria-current={reading && active === heading.id ? 'location' : undefined}
            style={{ paddingLeft: 14 + (heading.depth - 1) * 12 }}
            onClick={() => onJump(heading.id)}
          >
            {heading.text || '无标题'}
          </button>
        ))
      ) : (
        <p className={styles.outlineEmpty}>
          使用 # 创建标题
          <br />
          让思路井然有序
        </p>
      )}
    </nav>
  );
}
