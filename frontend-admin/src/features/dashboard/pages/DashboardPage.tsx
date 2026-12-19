import {
  CheckCircleOutlined,
  DollarOutlined,
  DownloadOutlined,
  FilePdfOutlined,
  FileTextOutlined,
  ProfileOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  DatePicker,
  Empty,
  Grid,
  Row,
  Select,
  Skeleton,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
  type TableColumnsType,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { type ReactNode, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { PageHeader } from '@/components/common/PageHeader';
import { statisticsApi } from '@/api/endpoints/statistics';
import { useAuthStore } from '@/features/auth/auth.store';
import { downloadBlob } from '@/lib/download';
import { formatCompactNumber, formatCurrency, formatDate } from '@/lib/format';
import { isBranchScopedRole } from '@/lib/roles';
import type { FinanceTimeItem, RevenueRouteItem } from '@/types/statistics';
import {
  toBranchChartData,
  toFinanceChartData,
  toRouteChartData,
  toTimeChartData,
} from '../chart-data';
import {
  useBranchOptions,
  useFinanceReport,
  useRevenueByBranch,
  useRevenueByRoute,
  useRevenueTimeReport,
} from '../hooks';

const { RangePicker } = DatePicker;

type DateRange = [Dayjs, Dayjs];

interface TooltipEntry {
  value?: number | string | ReadonlyArray<number | string>;
  dataKey?: string | number;
  name?: string;
  color?: string;
}

interface RevenueTooltipProps {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: string | number;
}

const CHART_Y_AXIS_WIDTH = 84;

const FINANCE_TOOLTIP_ROWS = [
  {
    dataKey: 'loi_nhuan_truoc_thue',
    name: 'Lợi nhuận trước thuế',
    color: '#7a5af8',
  },
  {
    dataKey: 'loi_nhuan_sau_thue',
    name: 'Lợi nhuận sau thuế',
    color: '#12b76a',
  },
] as const;

interface KpiCardProps {
  title: string;
  value: string | number;
  icon: ReactNode;
  color: string;
  loading: boolean;
  emphasis?: boolean;
}

function RevenueTooltip({ active, payload, label }: RevenueTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }

  const revenueEntry = payload.find((item) => item.dataKey === 'doanh_thu') ?? payload[0];
  const rawValue = revenueEntry?.value;
  const amount =
    typeof rawValue === 'number' || typeof rawValue === 'string' ? rawValue : undefined;

  return (
    <div
      style={{
        background: '#fff',
        border: '1px solid #eaecf0',
        borderRadius: 8,
        boxShadow: '0 8px 24px rgba(16, 24, 40, 0.12)',
        padding: '8px 12px',
      }}
    >
      <div style={{ color: '#344054', fontSize: 15, marginBottom: 4 }}>{label}</div>
      <div style={{ color: '#101828', fontWeight: 600 }}>{formatCurrency(amount)}</div>
    </div>
  );
}

function FinanceTooltip({ active, payload, label }: RevenueTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }

  return (
    <div
      style={{
        background: '#fff',
        border: '1px solid #eaecf0',
        borderRadius: 8,
        boxShadow: '0 8px 24px rgba(16, 24, 40, 0.12)',
        padding: '8px 12px',
      }}
    >
      <div style={{ color: '#344054', fontSize: 15, marginBottom: 6 }}>{label}</div>
      {FINANCE_TOOLTIP_ROWS.map((row) => {
        const entry = payload.find((item) => item.dataKey === row.dataKey);
        const rawValue = entry?.value;

        return (
          <div
            key={row.dataKey}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              marginTop: 4,
              fontSize: 15,
            }}
          >
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                backgroundColor: row.color,
                flex: '0 0 auto',
              }}
            />
            <span style={{ color: '#344054' }}>{row.name}:</span>
            <span style={{ color: '#101828', fontWeight: 600 }}>
              {formatCurrency(
                typeof rawValue === 'number' || typeof rawValue === 'string' ? rawValue : undefined,
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function shortRouteLabel(value: string): string {
  return value
    .replace(/^TP\. Hồ Chí Minh - /, 'TP.HCM - ')
    .replace('TP.HCM - Bà Rịa - Vũng Tàu', 'TP.HCM - Vũng Tàu')
    .replace(/\s*\([^)]*\)$/, '');
}

function compactRouteLabel(value: string): string {
  return shortRouteLabel(value).replace(/^TP\.HCM - /, '');
}

function compactBranchLabel(value: string): string {
  return value
    .replace(/^Phòng vé\s+/, '')
    .replace(/^Chi nhánh\s+/, '')
    .replace(/^Bến xe\s+/, 'BX ');
}

function KpiCard({ title, value, icon, color, loading, emphasis = false }: KpiCardProps) {
  return (
    <Card
      className={`page-card dashboard-kpi-card${emphasis ? ' is-emphasis' : ''}`}
      style={{ height: '100%' }}
      styles={{ body: { padding: 20, height: '100%' } }}
    >
      {loading ? (
        <Skeleton active title={false} paragraph={{ rows: 2 }} />
      ) : (
        <Statistic
          title={title}
          value={value}
          groupSeparator="."
          prefix={<span style={{ color }}>{icon}</span>}
          valueStyle={{ color: emphasis ? color : 'var(--mb-ink)', fontSize: 24, fontWeight: 700 }}
        />
      )}
    </Card>
  );
}

function QueryError({ error, title }: { error: Error | null; title: string }) {
  return (
    <Alert
      type="error"
      showIcon
      message={title}
      description={error?.message ?? 'Vui lòng thử lại sau'}
    />
  );
}

export function DashboardPage() {
  const { message } = App.useApp();
  const user = useAuthStore((state) => state.user);
  const [range, setRange] = useState<DateRange>(() => [dayjs().subtract(29, 'day'), dayjs()]);
  const [groupBy, setGroupBy] = useState<'day' | 'month' | 'year'>('day');
  const [branchId, setBranchId] = useState<number | undefined>();
  const [exporting, setExporting] = useState(false);
  const [pdfExporting, setPdfExporting] = useState(false);
  const screens = Grid.useBreakpoint();
  const isCompactChart = !screens.md;

  const canFilterBranch = user ? !isBranchScopedRole(user.ten_vai_tro) : false;

  const filters = {
    tu_ngay: range[0].format('YYYY-MM-DD'),
    den_ngay: range[1].format('YYYY-MM-DD'),
    ...(branchId ? { ma_chi_nhanh: branchId } : {}),
  };

  const timeQuery = useRevenueTimeReport({ ...filters, group_by: groupBy });
  const financeQuery = useFinanceReport({ ...filters, group_by: groupBy });
  const routeQuery = useRevenueByRoute(filters);
  const branchQuery = useRevenueByBranch(filters, canFilterBranch);
  const branchesQuery = useBranchOptions(canFilterBranch);

  if (!user) {
    return null;
  }

  const summary = timeQuery.data?.summary;
  const timeData = timeQuery.data
    ? toTimeChartData(timeQuery.data.items, timeQuery.data.group_by)
    : [];
  const finance = financeQuery.data?.summary;
  const financeData = financeQuery.data
    ? toFinanceChartData(financeQuery.data.items, financeQuery.data.group_by)
    : [];
  const routeData = toRouteChartData(routeQuery.data?.items ?? []);
  const branchData = toBranchChartData(branchQuery.data?.items ?? []);
  const isRefreshing =
    timeQuery.isFetching ||
    financeQuery.isFetching ||
    routeQuery.isFetching ||
    (canFilterBranch && branchQuery.isFetching);

  const presets = [
    { label: '7 ngày gần nhất', value: [dayjs().subtract(6, 'day'), dayjs()] as DateRange },
    { label: '30 ngày gần nhất', value: [dayjs().subtract(29, 'day'), dayjs()] as DateRange },
    { label: 'Tháng này', value: [dayjs().startOf('month'), dayjs()] as DateRange },
    { label: 'Năm nay', value: [dayjs().startOf('year'), dayjs()] as DateRange },
  ];

  const rangeLabel = timeQuery.data
    ? `${formatDate(timeQuery.data.range.tu_ngay)} – ${formatDate(timeQuery.data.range.den_ngay)}`
    : `${range[0].format('DD/MM/YYYY')} – ${range[1].format('DD/MM/YYYY')}`;

  const routeColumns: TableColumnsType<RevenueRouteItem> = [
    {
      title: 'Tuyến',
      dataIndex: 'ten_tuyen',
      key: 'ten_tuyen',
      render: (_value, record) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.ten_tuyen}</div>
          <Typography.Text style={{ color: '#475467', fontSize: 15 }}>
            {record.tinh_di} → {record.tinh_den}
          </Typography.Text>
        </div>
      ),
    },
    {
      title: 'Doanh thu gộp',
      dataIndex: 'doanh_thu_gop',
      key: 'doanh_thu_gop',
      align: 'right',
      render: (value: string) => formatCurrency(value),
    },
    {
      title: 'Tiền hoàn',
      dataIndex: 'tien_hoan',
      key: 'tien_hoan',
      align: 'right',
      render: (value: string) => formatCurrency(value),
    },
    {
      title: 'Doanh thu thuần',
      dataIndex: 'doanh_thu_thuan',
      key: 'doanh_thu_thuan',
      align: 'right',
      render: (value: string) => formatCurrency(value),
    },
    {
      title: 'Số đơn',
      dataIndex: 'so_don',
      key: 'so_don',
      align: 'right',
    },
    {
      title: 'Số vé',
      dataIndex: 'so_ve',
      key: 'so_ve',
      align: 'right',
    },
    {
      title: 'Đã soát',
      dataIndex: 'so_ve_da_soat',
      key: 'so_ve_da_soat',
      align: 'right',
    },
  ];

  const financeColumns: TableColumnsType<FinanceTimeItem> = [
    { title: 'Kỳ', dataIndex: 'ky', key: 'ky' },
    {
      title: 'Doanh thu thuần',
      dataIndex: 'doanh_thu_thuan',
      key: 'doanh_thu_thuan',
      align: 'right',
      render: (value: string) => formatCurrency(value),
    },
    {
      title: 'Quỹ lương',
      dataIndex: 'quy_luong',
      key: 'quy_luong',
      align: 'right',
      render: (value: string) => formatCurrency(value),
    },
    {
      title: 'Chi phí vận hành',
      dataIndex: 'chi_phi_van_hanh',
      key: 'chi_phi_van_hanh',
      align: 'right',
      render: (value: string) => formatCurrency(value),
    },
    {
      title: 'Lợi nhuận trước thuế',
      dataIndex: 'loi_nhuan_truoc_thue',
      key: 'loi_nhuan_truoc_thue',
      align: 'right',
      render: (value: string) => formatCurrency(value),
    },
    {
      title: 'Thuế TNDN',
      dataIndex: 'thue_tndn',
      key: 'thue_tndn',
      align: 'right',
      render: (value: string) => formatCurrency(value),
    },
    {
      title: 'Lợi nhuận sau thuế',
      dataIndex: 'loi_nhuan_sau_thue',
      key: 'loi_nhuan_sau_thue',
      align: 'right',
      render: (value: string) => formatCurrency(value),
    },
  ];

  function handleRangeChange(values: DateRange | null): void {
    if (values?.[0] && values[1]) {
      setRange([values[0], values[1]]);
    }
  }

  async function handleExportExcel(): Promise<void> {
    setExporting(true);
    try {
      const file = await statisticsApi.exportExcel({ ...filters, group_by: groupBy });
      downloadBlob(file.blob, file.filename);
      message.success('Đã xuất báo cáo Excel');
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'Xuất Excel thất bại');
    } finally {
      setExporting(false);
    }
  }

  async function handleExportPdf(): Promise<void> {
    setPdfExporting(true);
    try {
      const file = await statisticsApi.exportPdf({ ...filters, group_by: groupBy });
      downloadBlob(file.blob, file.filename);
      message.success('Đã xuất báo cáo PDF');
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'Xuất PDF thất bại');
    } finally {
      setPdfExporting(false);
    }
  }

  function refetchAll(): void {
    void timeQuery.refetch();
    void financeQuery.refetch();
    void routeQuery.refetch();

    if (canFilterBranch) {
      void branchQuery.refetch();
    }
  }

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <div className="dashboard-page-header">
        <PageHeader
          title="Tổng quan vận hành"
          description="Doanh thu, lợi nhuận và hiệu quả khai thác theo kỳ báo cáo."
        />
      </div>

      <Card className="page-card dashboard-filter-card" styles={{ body: { padding: 16 } }}>
        <div className="toolbar dashboard-toolbar" style={{ marginBottom: 0 }}>
          <Space wrap size={12} className="dashboard-filter-controls">
            <RangePicker
              value={range}
              allowClear={false}
              format="DD/MM/YYYY"
              presets={presets}
              onChange={(values) => {
                handleRangeChange(values as DateRange | null);
              }}
            />

            <Select<'day' | 'month' | 'year'>
              value={groupBy}
              style={{ width: 150 }}
              onChange={setGroupBy}
              options={[
                { value: 'day', label: 'Theo ngày' },
                { value: 'month', label: 'Theo tháng' },
                { value: 'year', label: 'Theo năm' },
              ]}
            />

            {canFilterBranch ? (
              <Select<number | undefined>
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder="Tất cả chi nhánh"
                style={{ width: 220 }}
                value={branchId}
                loading={branchesQuery.isFetching}
                onChange={(value) => setBranchId(value)}
                options={(branchesQuery.data ?? []).map((branch) => ({
                  value: branch.ma_chi_nhanh,
                  label: branch.ten_chi_nhanh,
                }))}
              />
            ) : (
              <Tag color="orange" style={{ marginInlineEnd: 0 }}>
                Chi nhánh #{user.ma_chi_nhanh ?? '—'}
              </Tag>
            )}
          </Space>

          <Space className="dashboard-filter-actions">
            <Typography.Text type="secondary" className="dashboard-range-label">
              {rangeLabel}
            </Typography.Text>
            <Button
              icon={<DownloadOutlined />}
              loading={exporting}
              onClick={() => void handleExportExcel()}
            >
              Xuất Excel
            </Button>
            <Button
              icon={<FilePdfOutlined />}
              loading={pdfExporting}
              onClick={() => void handleExportPdf()}
            >
              Xuất PDF
            </Button>
            <Button icon={<ReloadOutlined />} loading={isRefreshing} onClick={refetchAll}>
              Làm mới
            </Button>
          </Space>
        </div>
      </Card>

      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12} xl={6}>
          <KpiCard
            title="Doanh thu gộp"
            value={formatCurrency(summary?.doanh_thu_gop)}
            icon={<DollarOutlined />}
            color="#f26522"
            loading={timeQuery.isPending}
          />
        </Col>
        <Col xs={24} sm={12} xl={6}>
          <KpiCard
            title="Tiền hoàn vé"
            value={formatCurrency(summary?.tien_hoan)}
            icon={<FileTextOutlined />}
            color="#b42318"
            loading={timeQuery.isPending}
          />
        </Col>
        <Col xs={24} sm={12} xl={6}>
          <KpiCard
            title="Doanh thu thuần"
            value={formatCurrency(summary?.doanh_thu_thuan)}
            icon={<CheckCircleOutlined />}
            color="#087443"
            loading={timeQuery.isPending}
            emphasis
          />
        </Col>
        <Col xs={24} sm={12} xl={6}>
          <KpiCard
            title="Khách thực tế (vé hợp lệ)"
            value={summary?.so_ve ?? 0}
            icon={<ProfileOutlined />}
            color="#7a5af8"
            loading={timeQuery.isPending}
          />
        </Col>
      </Row>

      <Card
        className="page-card"
        title="Doanh thu theo thời gian"
        extra={
          <Tag>
            {groupBy === 'day' ? 'Theo ngày' : groupBy === 'month' ? 'Theo tháng' : 'Theo năm'}
          </Tag>
        }
      >
        {timeQuery.isError ? (
          <QueryError error={timeQuery.error} title="Không thể tải doanh thu theo thời gian" />
        ) : timeQuery.isPending ? (
          <Skeleton active paragraph={{ rows: 8 }} />
        ) : timeData.length === 0 ? (
          <Empty description="Chưa có dữ liệu trong khoảng thời gian này" />
        ) : (
          <ResponsiveContainer width="100%" height={300} className="dashboard-chart">
            <BarChart data={timeData} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eaecf0" />
              <XAxis
                dataKey="label"
                interval="preserveStartEnd"
                minTickGap={16}
                tickLine={false}
                axisLine={false}
                fontSize={14}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                fontSize={14}
                width={CHART_Y_AXIS_WIDTH}
                tickFormatter={(value: number) => formatCompactNumber(value)}
              />
              <Tooltip content={<RevenueTooltip />} cursor={{ fill: 'rgba(242, 101, 34, 0.06)' }} />
              <Bar
                dataKey="doanh_thu"
                name="Doanh thu"
                fill="#f26522"
                radius={[6, 6, 0, 0]}
                maxBarSize={48}
              />
            </BarChart>
          </ResponsiveContainer>
        )}
      </Card>

      <Card
        className="page-card"
        title="Số lượng khách theo thời gian"
        extra={<Tag>Vé hợp lệ, đã trừ hủy/hoàn</Tag>}
      >
        {timeQuery.isError ? (
          <QueryError error={timeQuery.error} title="Không thể tải số lượng khách" />
        ) : timeQuery.isPending ? (
          <Skeleton active paragraph={{ rows: 6 }} />
        ) : timeData.length === 0 ? (
          <Empty description="Chưa có dữ liệu khách trong khoảng thời gian này" />
        ) : (
          <ResponsiveContainer width="100%" height={260} className="dashboard-chart">
            <BarChart data={timeData} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eaecf0" />
              <XAxis
                dataKey="label"
                interval="preserveStartEnd"
                minTickGap={16}
                tickLine={false}
                axisLine={false}
                fontSize={14}
              />
              <YAxis
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                fontSize={14}
                width={CHART_Y_AXIS_WIDTH}
              />
              <Tooltip />
              <Bar dataKey="so_ve" name="Số khách" fill="#1677ff" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </Card>

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={canFilterBranch ? 12 : 24}>
          <Card className="page-card" title="Doanh thu theo tuyến" extra={<Tag>Top 8</Tag>}>
            {routeQuery.isError ? (
              <QueryError error={routeQuery.error} title="Không thể tải doanh thu theo tuyến" />
            ) : routeQuery.isPending ? (
              <Skeleton active paragraph={{ rows: 7 }} />
            ) : routeData.length === 0 ? (
              <Empty description="Chưa có dữ liệu tuyến" />
            ) : (
              <ResponsiveContainer
                width="100%"
                height={Math.max(300, routeData.length * 38 + 24)}
                className="dashboard-chart"
              >
                <BarChart
                  data={routeData}
                  layout="vertical"
                  margin={{ top: 0, right: 24, left: 8, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#eaecf0" />
                  <XAxis
                    type="number"
                    tickLine={false}
                    axisLine={false}
                    fontSize={14}
                    tickFormatter={(value: number) => formatCompactNumber(value)}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={isCompactChart ? 118 : 185}
                    tickLine={false}
                    axisLine={false}
                    fontSize={14}
                    tickFormatter={isCompactChart ? compactRouteLabel : shortRouteLabel}
                  />
                  <Tooltip
                    content={<RevenueTooltip />}
                    cursor={{ fill: 'rgba(22, 119, 255, 0.06)' }}
                  />
                  <Bar
                    dataKey="doanh_thu"
                    name="Doanh thu"
                    fill="#1677ff"
                    radius={[0, 6, 6, 0]}
                    maxBarSize={24}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </Card>
        </Col>

        {canFilterBranch && (
          <Col xs={24} xl={12}>
            <Card className="page-card" title="Doanh thu theo chi nhánh">
              {branchQuery.isError ? (
                <QueryError
                  error={branchQuery.error}
                  title="Không thể tải doanh thu theo chi nhánh"
                />
              ) : branchQuery.isPending ? (
                <Skeleton active paragraph={{ rows: 7 }} />
              ) : branchData.length === 0 ? (
                <Empty description="Chưa có dữ liệu chi nhánh" />
              ) : (
                <ResponsiveContainer
                  width="100%"
                  height={Math.max(300, branchData.length * 38 + 24)}
                  className="dashboard-chart"
                >
                  <BarChart
                    data={branchData}
                    layout="vertical"
                    margin={{ top: 0, right: 24, left: 8, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#eaecf0" />
                    <XAxis
                      type="number"
                      tickLine={false}
                      axisLine={false}
                      fontSize={14}
                      tickFormatter={(value: number) => formatCompactNumber(value)}
                    />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={isCompactChart ? 132 : 200}
                      tickLine={false}
                      axisLine={false}
                      fontSize={14}
                      tickFormatter={compactBranchLabel}
                    />
                    <Tooltip
                      content={<RevenueTooltip />}
                      cursor={{ fill: 'rgba(18, 183, 106, 0.06)' }}
                    />
                    <Bar
                      dataKey="doanh_thu"
                      name="Doanh thu"
                      fill="#12b76a"
                      radius={[0, 6, 6, 0]}
                      maxBarSize={24}
                    />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </Card>
          </Col>
        )}
      </Row>

      <Card className="page-card" title="Báo cáo tài chính & thu nhập">
        <Row gutter={[16, 16]} className="dashboard-finance-grid">
          <Col xs={24} sm={12} xl={8}>
            <div className="dashboard-finance-stat">
              <Statistic
                title="Doanh thu thuần"
                value={finance?.doanh_thu_thuan ?? 0}
                formatter={(value) => formatCurrency(value as number)}
              />
            </div>
          </Col>
          <Col xs={24} sm={12} xl={8}>
            <div className="dashboard-finance-stat">
              <Statistic
                title="Tổng quỹ lương"
                value={finance?.quy_luong ?? 0}
                formatter={(value) => formatCurrency(value as number)}
              />
            </div>
          </Col>
          <Col xs={24} sm={12} xl={8}>
            <div className="dashboard-finance-stat">
              <Statistic
                title="Thuế TNDN (20%)"
                value={finance?.thue_tndn ?? 0}
                formatter={(value) => formatCurrency(value as number)}
              />
            </div>
          </Col>
          <Col xs={24} sm={12} xl={8}>
            <div className="dashboard-finance-stat is-emphasis">
              <Statistic
                title="Lợi nhuận sau thuế"
                value={finance?.loi_nhuan_sau_thue ?? 0}
                formatter={(value) => formatCurrency(value as number)}
              />
            </div>
          </Col>
          <Col xs={24} sm={12} xl={8}>
            <div className="dashboard-finance-stat">
              <Statistic
                title="Thu nhập chịu thuế TNCN"
                value={finance?.thu_nhap_chiu_thue ?? 0}
                formatter={(value) => formatCurrency(value as number)}
              />
            </div>
          </Col>
          <Col xs={24} sm={12} xl={8}>
            <div className="dashboard-finance-stat">
              <Statistic
                title="Thuế TNCN đã khấu trừ"
                value={finance?.thue_tncn ?? 0}
                formatter={(value) => formatCurrency(value as number)}
              />
            </div>
          </Col>
        </Row>
      </Card>

      <Card className="page-card" title="Lợi nhuận doanh nghiệp theo thời gian">
        {financeQuery.isError ? (
          <QueryError error={financeQuery.error} title="Không thể tải báo cáo tài chính" />
        ) : financeQuery.isPending ? (
          <Skeleton active paragraph={{ rows: 7 }} />
        ) : financeData.length === 0 ? (
          <Empty description="Chưa có dữ liệu tài chính" />
        ) : (
          <ResponsiveContainer width="100%" height={300} className="dashboard-chart">
            <BarChart data={financeData} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eaecf0" />
              <XAxis
                dataKey="label"
                interval="preserveStartEnd"
                minTickGap={16}
                tickLine={false}
                axisLine={false}
                fontSize={14}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                fontSize={14}
                width={CHART_Y_AXIS_WIDTH}
                tickFormatter={(value: number) => formatCompactNumber(value)}
              />
              <Tooltip content={<FinanceTooltip />} />
              <Legend wrapperStyle={{ fontSize: 15 }} iconType="rect" />
              <Bar dataKey="loi_nhuan_truoc_thue" name="Lợi nhuận trước thuế" fill="#7a5af8" />
              <Bar dataKey="loi_nhuan_sau_thue" name="Lợi nhuận sau thuế" fill="#12b76a" />
            </BarChart>
          </ResponsiveContainer>
        )}
        <Table<FinanceTimeItem>
          className="dashboard-table"
          style={{ marginTop: 16 }}
          rowKey="ky"
          columns={financeColumns}
          dataSource={financeQuery.data?.items ?? []}
          loading={financeQuery.isPending}
          pagination={{ pageSize: 7, showSizeChanger: false }}
          scroll={{ x: 960 }}
          locale={{ emptyText: <Empty description="Chưa có dữ liệu" /> }}
        />
      </Card>

      <Card className="page-card" title="Chi tiết theo tuyến">
        {routeQuery.isError ? (
          <QueryError error={routeQuery.error} title="Không thể tải chi tiết tuyến" />
        ) : (
          <Table<RevenueRouteItem>
            className="dashboard-table"
            rowKey="ma_tuyen"
            columns={routeColumns}
            dataSource={routeQuery.data?.items ?? []}
            loading={routeQuery.isPending}
            pagination={{ pageSize: 5, showSizeChanger: false }}
            scroll={{ x: 720 }}
            locale={{ emptyText: <Empty description="Chưa có dữ liệu" /> }}
          />
        )}
      </Card>
    </Space>
  );
}

