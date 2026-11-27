import { useEffect, useState } from 'react';
import type { Report } from '../../shared/types';

const COLORS: Record<Report['grade'], [string, string]> = {
  excellent: ['#059669', '#34d399'],
  good: ['#4f46e5', '#818cf8'],
  fair: ['#d97706', '#fbbf24'],
  poor: ['#dc2626', '#f87171'],
};

/** 数字滚动动画：让分数出现时有「正在计算」的反馈，而不是静态数字 */
function useCountUp(target: number, duration = 900): number {
  const [value, setValue] = useState(0);
  useEffect(() => {
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setValue(Math.round(target * eased));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, duration]);
  return value;
}

export function ScoreRing({ score, grade }: { score: number; grade: Report['grade'] }) {
  const animated = useCountUp(score);
  const radius = 82;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - animated / 100);
  const [from, to] = COLORS[grade];

  return (
    <div className="score-ring" role="img" aria-label={`综合得分 ${score} 分`}>
      <svg viewBox="0 0 200 200">
        <defs>
          <linearGradient id={`ring-${grade}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={from} />
            <stop offset="100%" stopColor={to} />
          </linearGradient>
        </defs>
        <circle cx="100" cy="100" r={radius} fill="none" stroke="#eef2f7" strokeWidth="14" />
        <circle
          cx="100"
          cy="100"
          r={radius}
          fill="none"
          stroke={`url(#ring-${grade})`}
          strokeWidth="14"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform="rotate(-90 100 100)"
        />
      </svg>
      <div className="score-ring-center">
        <span className="score-number">{animated}</span>
        <span className="score-unit">/ 100</span>
      </div>
    </div>
  );
}
