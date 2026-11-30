import { createContext, useContext, type HTMLAttributes, type ReactNode } from 'react';

export interface CardProps extends HTMLAttributes<HTMLElement> {
  as?: 'section' | 'div' | 'aside' | 'article';
  /** Standard 16/18 padding. Leave off for cards that hold full-width rows or tables. */
  pad?: boolean;
  clip?: boolean;
  tone?: 'surface' | 'tint' | 'primary';
  children?: ReactNode;
}

export function Card({ as: Tag = 'section', pad, clip, tone = 'surface', className, children, ...rest }: CardProps) {
  const cls = ['card', pad && 'card--pad', clip && 'card--clip', tone !== 'surface' && `card--${tone}`, className].filter(Boolean).join(' ');
  return (
    <Tag className={cls} {...rest}>
      {children}
    </Tag>
  );
}

/** The heading level of card titles below; 3 under a page section that has its own h2. */
const TitleLevel = createContext<2 | 3>(2);

/** Round 3, batch A: card titles inside become h3 (e.g. a Settings section under its h2 heading). */
export function SubHeadings({ children }: { children: ReactNode }) {
  return <TitleLevel.Provider value={3}>{children}</TitleLevel.Provider>;
}

export function CardTitle({ children, action, id }: { children: ReactNode; action?: ReactNode; id?: string }) {
  const Heading = useContext(TitleLevel) === 3 ? 'h3' : 'h2';
  return (
    <div className="card__head">
      <Heading className="card-title" id={id}>
        {children}
      </Heading>
      {action}
    </div>
  );
}
