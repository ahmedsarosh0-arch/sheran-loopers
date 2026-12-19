import React, { useCallback, useRef } from 'react';

interface RotaryKnobProps {
  label: string;
  value: number;
  min?: number;
  max?: number;
  defaultValue?: number;
  size?: number;
  onChange: (value: number) => void;
  formatValue?: (value: number) => string;
  accent?: 'red' | 'amber' | 'green' | 'silver';
}

export const RotaryKnob: React.FC<RotaryKnobProps> = ({
  label,
  value,
  min = 0,
  max = 1.25,
  defaultValue = 0.85,
  size = 44,
  onChange,
  formatValue,
  accent = 'red',
}) => {
  const dragStartRef = useRef<{ y: number; value: number } | null>(null);

  const clamped = Math.max(min, Math.min(max, value));
  const norm = (clamped - min) / (max - min);
  const angleDeg = -135 + norm * 270;

  const accentStroke =
    accent === 'green'
      ? '#4ade80'
      : accent === 'amber'
        ? '#f59e0b'
        : accent === 'silver'
          ? '#d4d4d8'
          : '#ef4444';

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      dragStartRef.current = { y: e.clientY, value: clamped };
    },
    [clamped]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragStartRef.current) return;
      const dy = dragStartRef.current.y - e.clientY;
      const range = max - min;
      const next = dragStartRef.current.value + (dy / 110) * range;
      onChange(Math.max(min, Math.min(max, next)));
    },
    [max, min, onChange]
  );

  const handlePointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartRef.current) {
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      dragStartRef.current = null;
    }
  }, []);

  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      e.preventDefault();
      const step = (max - min) * 0.04;
      const next = clamped + (e.deltaY < 0 ? step : -step);
      onChange(Math.max(min, Math.min(max, next)));
    },
    [clamped, max, min, onChange]
  );

  const handleDoubleClick = useCallback(() => {
    onChange(defaultValue);
  }, [defaultValue, onChange]);

  const radius = size / 2 - 4;
  const cx = size / 2;
  const cy = size / 2;
  const circumference = 2 * Math.PI * radius;
  const arcFraction = 270 / 360;
  const totalArcLen = circumference * arcFraction;
  const activeArcLen = totalArcLen * norm;

  const displayStr = formatValue ? formatValue(clamped) : `${Math.round(norm * 100)}`;

  return (
    <div className="flex flex-col items-center gap-1 select-none shrink-0">
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={Math.round(min * 100)}
        aria-valuemax={Math.round(max * 100)}
        aria-valuenow={Math.round(clamped * 100)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        onDoubleClick={handleDoubleClick}
        onKeyDown={(e) => {
          const step = (max - min) * 0.05;
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
            e.preventDefault();
            onChange(Math.min(max, clamped + step));
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
            e.preventDefault();
            onChange(Math.max(min, clamped - step));
          }
        }}
        className="relative cursor-ns-resize touch-none rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        style={{ width: size, height: size }}
        title={`${label}: ${displayStr} (Drag or scroll, double-click reset)`}
      >
        {/* Outer value arc */}
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="absolute inset-0"
        >
          <circle
            cx={cx}
            cy={cy}
            r={radius}
            fill="none"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth={2.5}
            strokeDasharray={`${totalArcLen} ${circumference}`}
            strokeLinecap="round"
            transform={`rotate(135 ${cx} ${cy})`}
          />
          <circle
            cx={cx}
            cy={cy}
            r={radius}
            fill="none"
            stroke={accentStroke}
            strokeWidth={2.5}
            strokeDasharray={`${activeArcLen} ${circumference}`}
            strokeLinecap="round"
            transform={`rotate(135 ${cx} ${cy})`}
          />
        </svg>

        {/* Knurled metallic cap */}
        <div
          className="absolute rounded-full flex items-center justify-center"
          style={{
            inset: 6,
            background:
              'radial-gradient(circle at 35% 30%, #4b4d55 0%, #27282d 62%, #151619 100%)',
            boxShadow:
              '0 3px 6px rgba(0,0,0,0.75), inset 0 1px 0 rgba(255,255,255,0.22)',
            transform: `rotate(${angleDeg}deg)`,
          }}
        >
          <div
            className="rounded-full"
            style={{
              position: 'absolute',
              top: 3,
              width: 2.5,
              height: Math.max(6, size * 0.2),
              backgroundColor: accent === 'silver' ? '#f4f4f5' : accentStroke,
            }}
          />
        </div>
      </div>

      <div className="flex flex-col items-center leading-none gap-0.5">
        <span className="font-display text-[11px] font-semibold tracking-wider text-zinc-300 uppercase whitespace-nowrap">
          {label}
        </span>
        <span className="font-mono text-[10px] tabular-nums text-zinc-500">
          {displayStr}
        </span>
      </div>
    </div>
  );
};
