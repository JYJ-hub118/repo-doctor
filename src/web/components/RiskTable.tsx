import { useMemo, useState } from 'react';
import { Empty, Input, Select, Table } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { Category, Finding, Severity } from '../../shared/types';
import { SeverityTag } from './SeverityTag';

export const CATEGORY_LABEL: Record<Category, string> = {
  docs: '文档',
  deps: '依赖',
  scripts: '启动脚本',
  windows: 'Windows 脚本',
  paths: '硬编码路径',
  secrets: '密钥安全',
  hygiene: '工程规范',
};

const SEVERITY_OPTIONS: Array<{ value: 'all' | Severity; label: string }> = [
  { value: 'all', label: '全部级别' },
  { value: 'critical', label: '严重' },
  { value: 'high', label: '高' },
  { value: 'medium', label: '中' },
  { value: 'low', label: '低' },
  { value: 'info', label: '提示' },
];

const CATEGORY_OPTIONS: Array<{ value: 'all' | Category; label: string }> = [
  { value: 'all', label: '全部类别' },
  ...(Object.keys(CATEGORY_LABEL) as Category[]).map((key) => ({ value: key, label: CATEGORY_LABEL[key] })),
];

/** 可筛选的风险明细表；证据与建议放在展开行，保持列表密度 */
export function RiskTable({ findings }: { findings: Finding[] }) {
  const [severity, setSeverity] = useState<'all' | Severity>('all');
  const [category, setCategory] = useState<'all' | Category>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return findings.filter((finding) => {
      if (severity !== 'all' && finding.severity !== severity) return false;
      if (category !== 'all' && finding.category !== category) return false;
      if (!needle) return true;
      return `${finding.title} ${finding.message} ${finding.file ?? ''}`.toLowerCase().includes(needle);
    });
  }, [findings, severity, category, query]);

  const columns: ColumnsType<Finding> = [
    {
      title: '级别',
      dataIndex: 'severity',
      width: 92,
      render: (value: Severity) => <SeverityTag severity={value} />,
    },
    {
      title: '类别',
      dataIndex: 'category',
      width: 118,
      render: (value: Category) => <span className="category-text">{CATEGORY_LABEL[value]}</span>,
    },
    {
      title: '问题',
      dataIndex: 'title',
      render: (_value, finding) => (
        <div className="issue-cell">
          <strong>{finding.title}</strong>
          <span>{finding.message}</span>
        </div>
      ),
    },
    {
      title: '位置',
      dataIndex: 'file',
      width: 230,
      render: (_value, finding) =>
        finding.file ? (
          <span className="mono file-cell" title={`${finding.file}${finding.line ? `:${finding.line}` : ''}`}>
            {finding.file}
            {finding.line ? `:${finding.line}` : ''}
          </span>
        ) : (
          <span className="muted">—</span>
        ),
    },
    {
      title: '扣分',
      dataIndex: 'penalty',
      width: 76,
      align: 'right',
      render: (value: number) => (value > 0 ? <span className="penalty">-{value}</span> : <span className="muted">—</span>),
    },
  ];

  return (
    <div className="risk-table">
      <div className="table-toolbar">
        <div className="table-filters">
          <Select
            value={severity}
            onChange={(value) => setSeverity(value)}
            options={SEVERITY_OPTIONS}
            style={{ width: 132 }}
          />
          <Select
            value={category}
            onChange={(value) => setCategory(value)}
            options={CATEGORY_OPTIONS}
            style={{ width: 150 }}
          />
          <Input
            allowClear
            placeholder="搜索问题或文件"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            style={{ width: 230 }}
          />
        </div>
        <span className="result-count">共 {filtered.length} 项</span>
      </div>

      <Table<Finding>
        rowKey="id"
        columns={columns}
        dataSource={filtered}
        size="middle"
        rowClassName={(finding) => `row-${finding.severity}`}
        pagination={
          filtered.length > 8
            ? { pageSize: 8, showSizeChanger: false, showTotal: (total) => `共 ${total} 项` }
            : false
        }
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配的风险项" /> }}
        expandable={{
          rowExpandable: (finding) => Boolean(finding.evidence || finding.suggestion),
          expandedRowRender: (finding) => (
            <div className="finding-detail">
              {finding.evidence ? (
                <div className="detail-block">
                  <span className="detail-label">证据（已脱敏）</span>
                  <code>{finding.evidence}</code>
                </div>
              ) : null}
              <div className="detail-block">
                <span className="detail-label">修复建议</span>
                <p>{finding.suggestion}</p>
              </div>
              {finding.count && finding.count > 1 ? (
                <p className="muted">同类命中 {finding.count} 处，已合并展示。</p>
              ) : null}
            </div>
          ),
        }}
        scroll={{ x: 860 }}
      />
    </div>
  );
}
