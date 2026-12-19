import React from 'react';
import { Lock, Unlock } from 'lucide-react';

export const LOCKED_CARD_RING_CLASS = 'ring-1 ring-amber-400/75 dark:ring-amber-400/65';

interface CardPositionLockButtonProps {
  locked: boolean;
  onToggle: () => void;
  variant?: 'default' | 'glass';
  className?: string;
}

/**
 * Compact header button that toggles a card's individual position lock.
 * Sits beside Delete with a clear right margin so destructive clicks are avoided.
 */
export const CardPositionLockButton: React.FC<CardPositionLockButtonProps> = ({
  locked,
  onToggle,
  variant = 'default',
  className = '',
}) => {
  const label = locked ? 'Unlock position' : 'Lock position';

  if (variant === 'glass') {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        title={label}
        aria-label={label}
        aria-pressed={locked}
        className={`mr-1.5 p-1.5 rounded-lg backdrop-blur-md border shadow-sm transition ${
          locked
            ? 'bg-amber-500/85 hover:bg-amber-500 text-white border-amber-300/70'
            : 'bg-slate-900/68 hover:bg-slate-900/88 text-white border-white/15'
        } ${className}`}
      >
        {locked ? <Lock className="w-3.5 h-3.5 fill-current" /> : <Unlock className="w-3.5 h-3.5" />}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      title={label}
      aria-label={label}
      aria-pressed={locked}
      className={`mr-2 p-1 rounded-lg transition shrink-0 ${
        locked
          ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-400/60 hover:bg-amber-500/25'
          : 'text-slate-500 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700/80 opacity-75 hover:opacity-100'
      } ${className}`}
    >
      {locked ? (
        <Lock className="w-3.5 h-3.5 fill-amber-500/35" />
      ) : (
        <Unlock className="w-3.5 h-3.5" />
      )}
    </button>
  );
};
