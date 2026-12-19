import {
  CameraOutlined,
  CalculatorOutlined,
  DownloadOutlined,
  EditOutlined,
  FilePdfOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import {
  App,
  Button,
  Card,
  DatePicker,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  type TableColumnsType,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { payrollApi } from '@/api/endpoints/payroll';
import { getApiErrorMessage } from '@/api/http';
import { PageHeader } from '@/components/common/PageHeader';
import { QueryErrorAlert } from '@/components/common/QueryErrorAlert';
import { useAuthStore } from '@/features/auth/auth.store';
import { downloadBlob } from '@/lib/download';
import { formatCurrency, formatDate } from '@/lib/format';
import { getRoleLabel, ROLES, type RoleName } from '@/lib/roles';
import type {
  CreateShiftInput,
  PayrollConfigRecord,
  SalaryAdjustmentInput,
  SalaryRecord,
  ShiftRecord,
  ShiftType,
} from '@/types/payroll';
import {
  useAdjustSalary,
  useCreatePayrollConfig,
  useCreateShift,
  useGeneratePayroll,
  useMarkSalaryPaid,
  usePayrollConfigs,
  usePayrollRoles,
  usePayrollUsers,
  useSalaries,
  useShifts,
  useUpdateAttendance,
} from '../hooks';
import { buildPayrollConfigInput } from '../payroll-config';

const MONTHS = Array.from({ length: 12 }, (_, index) => ({
  value: index + 1,
  label: `Tháng ${index + 1}`,
}));
const YEARS = Array.from({ length: 5 }, (_, index) => dayjs().year() - 2 + index);
const SHIFT_LABELS: Record<ShiftType, string> = {
  SANG: 'Ca sáng',
  CHIEU: 'Ca chiều',
  TOI: 'Ca tối',
};

interface ShiftFormValues {
  ma_nguoi_dung: string;
  ngay_lam: Dayjs;
  loai_ca: ShiftType;
  so_gio: number;
  trang_thai: 'DA_CHAM_CONG' | 'VANG';
  ghi_chu?: string;
}

interface ConfigFormValues {
  scope: 'ROLE' | 'USER';
  ma_vai_tro?: number;
  ma_nguoi_dung?: string;
  luong_co_ban: number;
  tien_luong_gio: number;
  phu_cap_chuyen: number;
  ty_le_hoa_hong: number;
  giam_tru_tncn: number;
  ngay_hieu_luc: Dayjs;
  ghi_chu?: string;
}

interface AdjustmentFormValues {
  phu_cap_them: number;
  khau_tru: number;
  ghi_chu?: string;
}

export function PayrollPage() {
  const { message, modal } = App.useApp();
  const user = useAuthStore((state) => state.user);
  const isBranchManager = user?.ten_vai_tro === ROLES.QUAN_LY_CHI_NHANH;
  const [tab, setTab] = useState('shifts');
  const [month, setMonth] = useState(dayjs().month() + 1);
  const [year, setYear] = useState(dayjs().year());
  const [roleId, setRoleId] = useState<number | undefined>();
  const [shiftOpen, setShiftOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [pdfExporting, setPdfExporting] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [adjustingSalary, setAdjustingSalary] = useState<SalaryRecord | null>(null);
  const [form] = Form.useForm<ShiftFormValues>();
  const [configForm] = Form.useForm<ConfigFormValues>();
  const [adjustForm] = Form.useForm<AdjustmentFormValues>();
  const configScope = Form.useWatch('scope', configForm);
  const defaultConfigScope: ConfigFormValues['scope'] = isBranchManager ? 'USER' : 'ROLE';
  const effectiveConfigScope = isBranchManager ? 'USER' : configScope;
  const configScopeOptions: Array<{ value: ConfigFormValues['scope']; label: string }> =
    isBranchManager
      ? [{ value: 'USER', label: 'Theo nhân sự' }]
      : [
          { value: 'ROLE', label: 'Theo vai trò' },
          { value: 'USER', label: 'Theo nhân sự' },
        ];
  const filters = { thang: month, nam: year, ...(roleId ? { ma_vai_tro: roleId } : {}) };
  const shiftsQuery = useShifts(filters);
  const salariesQuery = useSalaries(filters);
  const configsQuery = usePayrollConfigs(filters);
  const usersQuery = usePayrollUsers();
  const rolesQuery = usePayrollRoles();
  const createShift = useCreateShift();
  const updateAttendance = useUpdateAttendance();
  const generatePayroll = useGeneratePayroll();
  const createConfig = useCreatePayrollConfig();
  const adjustSalary = useAdjustSalary();
  const markSalaryPaid = useMarkSalaryPaid();

  const payrollRoles: RoleName[] = [
    ROLES.QUAN_TRI_VIEN,
    ROLES.QUAN_LY_CHI_NHANH,
    ROLES.NHAN_VIEN_PHONG_VE,
    ROLES.DIEU_HANH,
    ROLES.TAI_XE,
  ];
  const roleOptions = (rolesQuery.data ?? []).filter((role) =>
    payrollRoles.includes(role.ten_vai_tro),
  );

  async function handleCreateShift(): Promise<void> {
    try {
      const values = await form.validateFields();
      const input: CreateShiftInput = {
        ma_nguoi_dung: values.ma_nguoi_dung,
        ngay_lam: values.ngay_lam.format('YYYY-MM-DD'),
        loai_ca: values.loai_ca,
        so_gio: values.so_gio,
        trang_thai: values.trang_thai,
        ghi_chu: values.ghi_chu?.trim() || null,
      };
      await createShift.mutateAsync(input);
      message.success('Đã thêm ca làm việc');
      setShiftOpen(false);
    } catch (error) {
      if (error instanceof Error) {
        message.error(error.message);
      }
    }
  }

  async function handleGenerate(): Promise<void> {
    try {
      const result = await generatePayroll.mutateAsync(filters);
      message.success(
        result.skipped_locked > 0
          ? `Đã tính lương tháng ${month}/${year}; bỏ qua ${result.skipped_locked} bảng lương đã chi trả`
          : `Đã tính lương tháng ${month}/${year}`,
      );
      setTab('salary');
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'Tính lương thất bại');
    }
  }

  async function handleExportExcel(): Promise<void> {
    setExporting(true);
    try {
      const file = await payrollApi.exportExcel(filters);
      downloadBlob(file.blob, file.filename);
      message.success('Đã xuất bảng lương Excel');
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'Xuất Excel thất bại');
    } finally {
      setExporting(false);
    }
  }

  async function handleExportPdf(): Promise<void> {
    setPdfExporting(true);
    try {
      const file = await payrollApi.exportPdf(filters);
      downloadBlob(file.blob, file.filename);
      message.success('Đã xuất bảng lương PDF');
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'Xuất PDF thất bại');
    } finally {
      setPdfExporting(false);
    }
  }

  async function handleCreateConfig(): Promise<void> {
    try {
      const values = await configForm.validateFields();
      const input = buildPayrollConfigInput({
        scope: isBranchManager ? 'USER' : values.scope,
        ma_vai_tro: values.ma_vai_tro,
        ma_nguoi_dung: values.ma_nguoi_dung,
        luong_co_ban: values.luong_co_ban,
        tien_luong_gio: values.tien_luong_gio,
        phu_cap_chuyen: values.phu_cap_chuyen,
        ty_le_hoa_hong: values.ty_le_hoa_hong,
        giam_tru_tncn: values.giam_tru_tncn,
        ngay_hieu_luc: values.ngay_hieu_luc.format('YYYY-MM-DD'),
        ghi_chu: values.ghi_chu,
      });
      await createConfig.mutateAsync(input);
      message.success('Đã thêm cấu hình lương');
      setConfigOpen(false);
    } catch (error) {
      message.error(getApiErrorMessage(error));
    }
  }

  async function confirmPaySalary(salary: SalaryRecord): Promise<void> {
    const confirmed = await modal.confirm({
      title: `Chi trả lương ${salary.ho_va_ten}?`,
      content: `Xác nhận đã chi ${formatCurrency(salary.thuc_linh)} cho tháng ${salary.thang}/${salary.nam}. Sau khi chi trả, bảng lương sẽ bị khóa.`,
      okText: 'Xác nhận chi trả',
      cancelText: 'Hủy',
    });

    if (!confirmed) {
      return;
    }

    try {
      await markSalaryPaid.mutateAsync(salary.ma_luong);
      message.success('Đã ghi nhận chi trả lương');
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'Chi trả thất bại');
    }
  }

  function openAdjustment(salary: SalaryRecord): void {
    setAdjustingSalary(salary);
    adjustForm.setFieldsValue({
      phu_cap_them: Number(salary.phu_cap_them),
      khau_tru: Number(salary.khau_tru),
      ghi_chu: salary.ghi_chu_dieu_chinh ?? '',
    });
  }

  async function handleAdjustSalary(): Promise<void> {
    if (!adjustingSalary) {
      return;
    }

    try {
      const values = await adjustForm.validateFields();
      const input: SalaryAdjustmentInput = {
        phu_cap_them: values.phu_cap_them,
        khau_tru: values.khau_tru,
        ghi_chu: values.ghi_chu?.trim() || null,
      };
      await adjustSalary.mutateAsync({ id: adjustingSalary.ma_luong, input });
      message.success('Đã điều chỉnh lương');
      setAdjustingSalary(null);
    } catch (error) {
      if (error instanceof Error) {
        message.error(error.message);
      }
    }
  }

  const configColumns: TableColumnsType<PayrollConfigRecord> = [
    {
      title: 'Ngày hiệu lực',
      dataIndex: 'ngay_hieu_luc',
      key: 'ngay_hieu_luc',
      width: 120,
      render: (value: string) => formatDate(value),
    },
    {
      title: 'Phạm vi',
      key: 'scope',
      width: 190,
      render: (_value, record) =>
        record.ma_nguoi_dung
          ? `${record.ho_va_ten ?? ''} (nhân sự)`
          : `${getRoleLabel(record.ten_vai_tro ?? 'KHACH_HANG')} (vai trò)`,
    },
    {
      title: 'Lương cơ bản',
      dataIndex: 'luong_co_ban',
      key: 'luong_co_ban',
      width: 140,
      align: 'right',
      render: (value: string) => formatCurrency(value),
    },
    {
      title: 'Tiền/giờ',
      dataIndex: 'tien_luong_gio',
      key: 'tien_luong_gio',
      width: 120,
      align: 'right',
      render: (value: string) => formatCurrency(value),
    },
    {
      title: 'Phụ cấp/chuyến',
      dataIndex: 'phu_cap_chuyen',
      key: 'phu_cap_chuyen',
      width: 150,
      align: 'right',
      render: (value: string) => formatCurrency(value),
    },
    {
      title: 'Hoa hồng',
      dataIndex: 'ty_le_hoa_hong',
      key: 'ty_le_hoa_hong',
      width: 100,
      align: 'right',
      render: (value: string) => `${(Number(value) * 100).toFixed(0)}%`,
    },
    {
      title: 'Giảm trừ TNCN',
      dataIndex: 'giam_tru_tncn',
      key: 'giam_tru_tncn',
      width: 140,
      align: 'right',
      render: (value: string) => formatCurrency(value),
    },
    { title: 'Ghi chú', dataIndex: 'ghi_chu', key: 'ghi_chu', width: 150 },
  ];

  const shiftColumns: TableColumnsType<ShiftRecord> = [
    { title: 'Ngày', dataIndex: 'ngay_lam', key: 'ngay_lam', width: 110, render: formatDate },
    {
      title: 'Nhân sự',
      key: 'user',
      width: 220,
      render: (_value, record) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.ho_va_ten}</div>
          <Typography.Text type="secondary" style={{ fontSize: 15 }}>
            {getRoleLabel(record.ten_vai_tro)}
          </Typography.Text>
        </div>
      ),
    },
    {
      title: 'Ca',
      dataIndex: 'loai_ca',
      key: 'loai_ca',
      width: 110,
      render: (value: ShiftType) => SHIFT_LABELS[value],
    },
    { title: 'Số giờ', dataIndex: 'so_gio', key: 'so_gio', width: 90, align: 'right' },
    {
      title: 'Chấm công',
      dataIndex: 'trang_thai',
      key: 'trang_thai',
      width: 130,
      render: (value: ShiftRecord['trang_thai']) => (
        <Tag color={value === 'DA_CHAM_CONG' ? 'green' : 'red'}>
          {value === 'DA_CHAM_CONG' ? 'Có mặt' : 'Vắng'}
        </Tag>
      ),
    },
    {
      title: '',
      key: 'actions',
      width: 150,
      render: (_value, record) => (
        <Button
          size="small"
          icon={<CameraOutlined />}
          loading={updateAttendance.isPending}
          onClick={() => {
            const next = record.trang_thai === 'DA_CHAM_CONG' ? 'VANG' : 'DA_CHAM_CONG';
            void updateAttendance
              .mutateAsync({ id: record.ma_ca, status: next })
              .then(() => message.success('Đã cập nhật chấm công'))
              .catch((error: unknown) =>
                message.error(error instanceof Error ? error.message : 'Cập nhật thất bại'),
              );
          }}
        >
          {record.trang_thai === 'DA_CHAM_CONG' ? 'Đánh vắng' : 'Chấm công'}
        </Button>
      ),
    },
  ];

  const salaryColumns: TableColumnsType<SalaryRecord> = [
    { title: 'Họ tên', dataIndex: 'ho_va_ten', key: 'ho_va_ten', width: 170 },
    {
      title: 'Vai trò',
      dataIndex: 'ten_vai_tro',
      key: 'ten_vai_tro',
      width: 130,
      render: (value: SalaryRecord['ten_vai_tro']) => getRoleLabel(value),
    },
    { title: 'Số ca', dataIndex: 'so_ca_lam', key: 'so_ca_lam', width: 80, align: 'right' },
    {
      title: 'Số chuyến',
      dataIndex: 'so_chuyen_hoan_thanh',
      key: 'so_chuyen_hoan_thanh',
      width: 90,
      align: 'right',
    },
    {
      title: 'Lương cơ bản',
      dataIndex: 'luong_co_ban',
      key: 'luong_co_ban',
      width: 140,
      align: 'right',
      render: (value: string) => formatCurrency(value),
    },
    {
      title: 'Phụ cấp/Thưởng',
      key: 'bonus',
      width: 150,
      align: 'right',
      render: (_value, record) =>
        formatCurrency(Number(record.phu_cap_chuyen) + Number(record.thuong_doanh_so)),
    },
    {
      title: 'Tổng thu nhập',
      dataIndex: 'tong_thu_nhap',
      key: 'tong_thu_nhap',
      width: 150,
      align: 'right',
      render: (value: string) => formatCurrency(value),
    },
    {
      title: 'Thuế TNCN',
      dataIndex: 'thue_tncn',
      key: 'thue_tncn',
      width: 130,
      align: 'right',
      render: (value: string) => formatCurrency(value),
    },
    {
      title: 'Thực lĩnh',
      dataIndex: 'thuc_linh',
      key: 'thuc_linh',
      width: 150,
      align: 'right',
      render: (value: string) => <Typography.Text strong>{formatCurrency(value)}</Typography.Text>,
    },
    {
      title: 'Phụ cấp thêm',
      dataIndex: 'phu_cap_them',
      key: 'phu_cap_them',
      width: 130,
      align: 'right',
      render: (value: string) => formatCurrency(value),
    },
    {
      title: 'Khấu trừ',
      dataIndex: 'khau_tru',
      key: 'khau_tru',
      width: 110,
      align: 'right',
      render: (value: string) => formatCurrency(value),
    },
    {
      title: 'Thao tác',
      key: 'actions',
      width: 150,
      render: (_value, record) =>
        record.trang_thai_chi_tra === 'DA_CHI' ? (
          <Tag color="green">Đã khóa</Tag>
        ) : (
          <Space direction="vertical" size={4}>
            <Button size="small" icon={<EditOutlined />} onClick={() => openAdjustment(record)}>
              Điều chỉnh
            </Button>
            <Button
              size="small"
              onClick={() => {
                void confirmPaySalary(record);
              }}
            >
              Chi trả
            </Button>
          </Space>
        ),
    },
  ];

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <PageHeader
        title="Ca làm việc & Lương"
        description="Phân ca, chấm công và tính lương tài xế, nhân viên theo tháng."
        extra={
          <Space>
            <Select value={month} style={{ width: 120 }} options={MONTHS} onChange={setMonth} />
            <Select
              value={year}
              style={{ width: 110 }}
              options={YEARS.map((value) => ({ value, label: `Năm ${value}` }))}
              onChange={setYear}
            />
            {tab === 'shifts' ? (
              <Button
                type="primary"
                icon={<PlusOutlined />}
                onClick={() => {
                  form.setFieldsValue({
                    ngay_lam: dayjs(),
                    loai_ca: 'SANG',
                    so_gio: 8,
                    trang_thai: 'DA_CHAM_CONG',
                  });
                  setShiftOpen(true);
                }}
              >
                Thêm ca
              </Button>
            ) : tab === 'salary' ? (
              <Space>
                <Button
                  icon={<DownloadOutlined />}
                  loading={exporting}
                  onClick={() => void handleExportExcel()}
                >
                  Xuất bảng lương Excel
                </Button>
                <Button
                  icon={<FilePdfOutlined />}
                  loading={pdfExporting}
                  onClick={() => void handleExportPdf()}
                >
                  Xuất PDF
                </Button>
                <Button
                  type="primary"
                  icon={<CalculatorOutlined />}
                  loading={generatePayroll.isPending}
                  onClick={() => void handleGenerate()}
                >
                  Tính lương tự động
                </Button>
              </Space>
            ) : (
              <Button
                type="primary"
                icon={<PlusOutlined />}
                onClick={() => {
                  configForm.resetFields();
                  configForm.setFieldsValue({
                    scope: defaultConfigScope,
                    luong_co_ban: 0,
                    tien_luong_gio: 35000,
                    phu_cap_chuyen: 150000,
                    ty_le_hoa_hong: 0.02,
                    giam_tru_tncn: 11000000,
                    ngay_hieu_luc: dayjs(),
                  });
                  setConfigOpen(true);
                }}
              >
                Thêm cấu hình lương
              </Button>
            )}
          </Space>
        }
      />

      <Card className="page-card">
        <Space wrap style={{ marginBottom: 16 }}>
          <Select
            allowClear
            placeholder="Lọc vai trò"
            style={{ width: 200 }}
            value={roleId}
            loading={rolesQuery.isFetching}
            options={roleOptions.map((role) => ({
              value: role.ma_vai_tro,
              label: getRoleLabel(role.ten_vai_tro),
            }))}
            onChange={setRoleId}
          />
        </Space>

        <Tabs
          activeKey={tab}
          onChange={setTab}
          items={[
            {
              key: 'shifts',
              label: 'Phân ca & Chấm công',
              children: shiftsQuery.isError ? (
                <QueryErrorAlert
                  error={shiftsQuery.error}
                  title="Không thể tải ca làm việc"
                  onRetry={() => void shiftsQuery.refetch()}
                />
              ) : (
                <Table<ShiftRecord>
                  className="table-compact"
                  size="middle"
                  rowKey="ma_ca"
                  columns={shiftColumns}
                  dataSource={shiftsQuery.data ?? []}
                  loading={shiftsQuery.isPending}
                  pagination={{ pageSize: 10 }}
                  scroll={{ x: 820 }}
                  locale={{ emptyText: <Empty description="Chưa có ca làm việc" /> }}
                />
              ),
            },
            {
              key: 'salary',
              label: 'Bảng lương',
              children: salariesQuery.isError ? (
                <QueryErrorAlert
                  error={salariesQuery.error}
                  title="Không thể tải bảng lương"
                  onRetry={() => void salariesQuery.refetch()}
                />
              ) : (
                <Table<SalaryRecord>
                  className="table-compact"
                  size="middle"
                  rowKey="ma_luong"
                  columns={salaryColumns}
                  dataSource={salariesQuery.data ?? []}
                  loading={salariesQuery.isPending}
                  pagination={{ pageSize: 10 }}
                  scroll={{ x: 1600 }}
                  locale={{ emptyText: <Empty description="Chưa có bảng lương tháng này" /> }}
                />
              ),
            },
            {
              key: 'config',
              label: 'Cấu hình lương',
              children: configsQuery.isError ? (
                <QueryErrorAlert
                  error={configsQuery.error}
                  title="Không thể tải cấu hình lương"
                  onRetry={() => void configsQuery.refetch()}
                />
              ) : (
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  <Typography.Text type="secondary">
                    Cấu hình có ngày hiệu lực cụ thể nhưng được áp dụng từ đầu tháng chứa ngày đó.
                    Nhân sự sẽ dùng cấu hình riêng nếu có, nếu không sẽ dùng cấu hình vai trò.
                  </Typography.Text>
                  <Table<PayrollConfigRecord>
                    className="table-compact"
                    size="middle"
                    rowKey="ma_cau_hinh"
                    columns={configColumns}
                    dataSource={configsQuery.data ?? []}
                    loading={configsQuery.isPending}
                    pagination={{ pageSize: 10 }}
                    scroll={{ x: 1120 }}
                    locale={{ emptyText: <Empty description="Chưa có cấu hình lương" /> }}
                  />
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title="Thêm ca làm việc"
        open={shiftOpen}
        okText="Lưu"
        cancelText="Hủy"
        confirmLoading={createShift.isPending}
        onOk={() => void handleCreateShift()}
        onCancel={() => setShiftOpen(false)}
      >
        <Form<ShiftFormValues> form={form} layout="vertical" requiredMark={false}>
          <Form.Item
            name="ma_nguoi_dung"
            label="Nhân sự"
            rules={[{ required: true, message: 'Chọn nhân sự' }]}
          >
            <Select
              showSearch
              optionFilterProp="label"
              loading={usersQuery.isFetching}
              options={(usersQuery.data ?? []).map((user) => ({
                value: user.ma_nguoi_dung,
                label: `${user.ho_va_ten} · ${getRoleLabel(user.ten_vai_tro)}`,
              }))}
            />
          </Form.Item>
          <Space size={12} wrap>
            <Form.Item
              name="ngay_lam"
              label="Ngày làm"
              rules={[{ required: true, message: 'Chọn ngày' }]}
            >
              <DatePicker format="DD/MM/YYYY" />
            </Form.Item>
            <Form.Item
              name="loai_ca"
              label="Loại ca"
              rules={[{ required: true, message: 'Chọn ca' }]}
            >
              <Select
                style={{ width: 140 }}
                options={Object.entries(SHIFT_LABELS).map(([value, label]) => ({ value, label }))}
              />
            </Form.Item>
            <Form.Item
              name="so_gio"
              label="Số giờ"
              rules={[{ required: true, message: 'Nhập số giờ' }]}
            >
              <InputNumber min={0.5} max={24} step={0.5} />
            </Form.Item>
            <Form.Item
              name="trang_thai"
              label="Chấm công"
              rules={[{ required: true, message: 'Chọn trạng thái' }]}
            >
              <Select
                style={{ width: 150 }}
                options={[
                  { value: 'DA_CHAM_CONG', label: 'Có mặt' },
                  { value: 'VANG', label: 'Vắng' },
                ]}
              />
            </Form.Item>
          </Space>
          <Form.Item name="ghi_chu" label="Ghi chú">
            <Input maxLength={255} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="Thêm cấu hình lương"
        open={configOpen}
        okText="Lưu cấu hình"
        cancelText="Hủy"
        confirmLoading={createConfig.isPending}
        onOk={() => void handleCreateConfig()}
        onCancel={() => setConfigOpen(false)}
      >
        <Form<ConfigFormValues> form={configForm} layout="vertical" requiredMark={false}>
          <Form.Item
            name="scope"
            label="Phạm vi áp dụng"
            rules={[{ required: true, message: 'Chọn phạm vi' }]}
          >
            <Select aria-label="Phạm vi áp dụng" options={configScopeOptions} />
          </Form.Item>
          {effectiveConfigScope === 'USER' ? (
            <Form.Item
              name="ma_nguoi_dung"
              label="Nhân sự"
              rules={[{ required: true, message: 'Chọn nhân sự' }]}
            >
              <Select
                showSearch
                optionFilterProp="label"
                options={(usersQuery.data ?? []).map((user) => ({
                  value: user.ma_nguoi_dung,
                  label: `${user.ho_va_ten} · ${getRoleLabel(user.ten_vai_tro)}`,
                }))}
              />
            </Form.Item>
          ) : (
            <Form.Item
              name="ma_vai_tro"
              label="Vai trò"
              rules={[{ required: true, message: 'Chọn vai trò' }]}
            >
              <Select
                options={roleOptions.map((role) => ({
                  value: role.ma_vai_tro,
                  label: getRoleLabel(role.ten_vai_tro),
                }))}
              />
            </Form.Item>
          )}
          <Space size={12} wrap>
            <Form.Item
              name="luong_co_ban"
              label="Lương cơ bản"
              rules={[{ required: true, message: 'Nhập lương cơ bản' }]}
            >
              <InputNumber min={0} step={100000} addonAfter="đ" />
            </Form.Item>
            <Form.Item
              name="tien_luong_gio"
              label="Tiền/giờ"
              rules={[{ required: true, message: 'Nhập tiền/giờ' }]}
            >
              <InputNumber min={0} step={1000} addonAfter="đ" />
            </Form.Item>
            <Form.Item
              name="phu_cap_chuyen"
              label="Phụ cấp/chuyến"
              rules={[{ required: true, message: 'Nhập phụ cấp' }]}
            >
              <InputNumber min={0} step={10000} addonAfter="đ" />
            </Form.Item>
            <Form.Item
              name="ty_le_hoa_hong"
              label="Tỷ lệ hoa hồng"
              rules={[{ required: true, message: 'Nhập tỷ lệ' }]}
            >
              <InputNumber min={0} max={1} step={0.01} />
            </Form.Item>
            <Form.Item
              name="giam_tru_tncn"
              label="Giảm trừ TNCN"
              rules={[{ required: true, message: 'Nhập giảm trừ' }]}
            >
              <InputNumber min={0} step={100000} addonAfter="đ" />
            </Form.Item>
            <Form.Item
              name="ngay_hieu_luc"
              label="Ngày hiệu lực"
              rules={[{ required: true, message: 'Chọn ngày hiệu lực' }]}
            >
              <DatePicker format="DD/MM/YYYY" />
            </Form.Item>
          </Space>
          <Form.Item name="ghi_chu" label="Ghi chú">
            <Input maxLength={255} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={`Điều chỉnh lương ${adjustingSalary?.ho_va_ten ?? ''}`}
        open={Boolean(adjustingSalary)}
        okText="Lưu điều chỉnh"
        cancelText="Hủy"
        confirmLoading={adjustSalary.isPending}
        onOk={() => void handleAdjustSalary()}
        onCancel={() => setAdjustingSalary(null)}
      >
        <Form<AdjustmentFormValues> form={adjustForm} layout="vertical" requiredMark={false}>
          <Form.Item
            name="phu_cap_them"
            label="Phụ cấp thêm (chịu thuế TNCN)"
            rules={[{ required: true, message: 'Nhập phụ cấp thêm' }]}
          >
            <InputNumber min={0} step={10000} addonAfter="đ" style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item
            name="khau_tru"
            label="Khấu trừ (sau thuế)"
            rules={[{ required: true, message: 'Nhập khấu trừ' }]}
          >
            <InputNumber min={0} step={10000} addonAfter="đ" style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="ghi_chu" label="Ghi chú điều chỉnh">
            <Input.TextArea rows={3} maxLength={255} showCount />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}

