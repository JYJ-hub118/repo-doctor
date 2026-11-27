import type { Severity } from '../../shared/types';

export const SEVERITY_META: Record<Severity, { label: string; color: string; bg: string }> = {
  critical: { label: '严重', color: '#b91c1c', bg: '#fef2f2' },
  high: { label: '高', color: '#c2410c', bg: '#fff7ed' },
  medium: { label: '中', color: '#a16207', bg: '#fefce8' },
  low: { label: '低', color: '#475569', bg: '#f1f5f9' },
  info: { label: '提示', color: '#64748b', bg: '#f8fafc' },
};

export function SeverityTag({ severity }: { severity: Severity }) {
  const meta = SEVERITY_META[severity];
  return (
    <span className="severity-pill" style={{ color: meta.color, background: meta.bg }}>
      <i style={{ background: meta.color }} />
      {meta.label}
    </span>
  );
}
