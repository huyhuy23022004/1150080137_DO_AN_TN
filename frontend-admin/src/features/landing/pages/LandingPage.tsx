import {
  ArrowRightOutlined,
  CalendarOutlined,
  CheckCircleFilled,
  ClockCircleOutlined,
  EnvironmentOutlined,
  GlobalOutlined,
  MailOutlined,
  MobileOutlined,
  PhoneOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  ThunderboltFilled,
  WalletOutlined,
} from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, DatePicker, Empty, Select, Skeleton, Tag } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { tripsApi } from '@/api/endpoints/trips';
import { queryKeys } from '@/api/query-keys';
import { useAuthStore } from '@/features/auth/auth.store';
import { useBranchOptions } from '@/features/branches/hooks';
import { useRouteOptions, useRouteProvinces } from '@/features/routes/hooks';
import { useVehicleTypeOptions } from '@/features/vehicle-types/hooks';
import {
  formatCurrency,
  formatDate,
  formatDistance,
  formatDuration,
  formatNumber,
  formatTime,
} from '@/lib/format';
import { getLandingPath } from '@/lib/roles';
import { calculateSeatPrice } from '@/lib/ticket-pricing';
import type { Branch } from '@/types/branch';
import type { Route } from '@/types/route';
import type { PublicTripSearchFilters, Trip } from '@/types/trip';
import type { VehicleType } from '@/types/vehicle-type';
import '../landing.css';

const HUB_PROVINCE = 'TP. Hồ Chí Minh';
const FALLBACK_PROVINCES = [
  'TP. Hồ Chí Minh',
  'Lâm Đồng',
  'Bà Rịa - Vũng Tàu',
  'Cần Thơ',
  'Khánh Hòa',
];
const FEATURED_ROUTES = [
  {
    province: 'Lâm Đồng',
    title: 'TP.HCM ↔ Đà Lạt',
    subtitle: 'Lâm Đồng',
    fallbackKm: 305,
    fallbackMinutes: 390,
  },
  {
    province: 'Bà Rịa - Vũng Tàu',
    title: 'TP.HCM ↔ Vũng Tàu',
    subtitle: 'Bà Rịa - Vũng Tàu',
    fallbackKm: 100,
    fallbackMinutes: 150,
  },
  {
    province: 'Cần Thơ',
    title: 'TP.HCM ↔ Cần Thơ',
    subtitle: 'Cần Thơ',
    fallbackKm: 170,
    fallbackMinutes: 210,
  },
  {
    province: 'Khánh Hòa',
    title: 'TP.HCM ↔ Nha Trang',
    subtitle: 'Khánh Hòa',
    fallbackKm: 440,
    fallbackMinutes: 480,
  },
] as const;

interface FeaturedRoute {
  province: string;
  title: string;
  subtitle: string;
  distance: string | null;
  duration: number | null;
}

function findForwardRoute(routes: Route[], province: string): Route | undefined {
  return routes.find((route) => route.tinh_di === HUB_PROVINCE && route.tinh_den === province);
}

function featuredRouteCards(routes: Route[]): FeaturedRoute[] {
  return FEATURED_ROUTES.map((item) => {
    const route = findForwardRoute(routes, item.province);
    return {
      province: item.province,
      title: item.title,
      subtitle: item.subtitle,
      distance: route?.khoang_cach_km ?? String(item.fallbackKm),
      duration: route?.thoi_gian_chay_du_kien ?? item.fallbackMinutes,
    };
  });
}

function vehicleSummary(vehicleTypes: VehicleType[]): {
  name: string;
  seats: number;
  floors: number;
} {
  const vehicle =
    vehicleTypes.find((item) => item.ten_loai_xe.toLowerCase().includes('limousine 34')) ??
    vehicleTypes[0];
  return {
    name: vehicle?.ten_loai_xe ?? 'Limousine 34 Phòng',
    seats: vehicle?.tong_so_ghe ?? 34,
    floors: vehicle?.so_tang ?? 2,
  };
}

function PriceBlock({ trip }: { trip: Trip }) {
  return (
    <div className="landing-trip-prices">
      <span>
        <small>Ghế thường</small>
        <strong>{formatCurrency(calculateSeatPrice(trip.gia_ve_co_ban, 'THUONG'))}</strong>
      </span>
      <span>
        <small>Ghế VIP</small>
        <strong>{formatCurrency(calculateSeatPrice(trip.gia_ve_co_ban, 'VIP'))}</strong>
      </span>
    </div>
  );
}

export function LandingPage() {
  const user = useAuthStore((state) => state.user);
  const routesQuery = useRouteOptions();
  const provincesQuery = useRouteProvinces();
  const branchesQuery = useBranchOptions();
  const vehicleTypesQuery = useVehicleTypeOptions();

  const provinceOptions = provincesQuery.data?.provinces?.length
    ? [
        provincesQuery.data.hub,
        ...provincesQuery.data.provinces.filter(
          (province) => province !== provincesQuery.data?.hub,
        ),
      ]
    : FALLBACK_PROVINCES;

  const [departure, setDeparture] = useState(HUB_PROVINCE);
  const [destination, setDestination] = useState('Lâm Đồng');
  const [travelDate, setTravelDate] = useState<Dayjs>(() => dayjs().add(1, 'day'));
  const [formError, setFormError] = useState<string | null>(null);
  const [submittedFilters, setSubmittedFilters] = useState<PublicTripSearchFilters | null>(null);

  const tripsQuery = useQuery({
    queryKey: queryKeys.trips.publicSearch(
      submittedFilters ?? { tinh_di: departure, tinh_den: destination, page: 1, limit: 6 },
    ),
    queryFn: () => tripsApi.searchPublic(submittedFilters as PublicTripSearchFilters),
    enabled: submittedFilters !== null,
    staleTime: 30_000,
  });

  const routes = routesQuery.data ?? [];
  const branches = branchesQuery.data ?? [];
  const featuredRoutes = featuredRouteCards(routes);
  const vehicle = vehicleSummary(vehicleTypesQuery.data ?? []);
  const apkUrl = import.meta.env.VITE_ANDROID_APK_URL?.trim() || null;
  const trips = tripsQuery.data?.items ?? [];
  const branchCount = branches.length || 6;
  const routeCount = routes.length || 8;

  function applyFeaturedRoute(province: string): void {
    setDeparture(HUB_PROVINCE);
    setDestination(province);
    setTravelDate(dayjs().add(1, 'day'));
    setFormError(null);
    window.setTimeout(() => {
      document.getElementById('tra-cuu')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 0);
  }

  function handleSearch(): void {
    if (!departure || !destination) {
      setFormError('Vui lòng chọn điểm đi và điểm đến.');
      return;
    }

    if (departure === destination) {
      setFormError('Điểm đi và điểm đến không được trùng nhau.');
      return;
    }

    setFormError(null);
    setSubmittedFilters({
      tinh_di: departure,
      tinh_den: destination,
      ngay: travelDate.format('YYYY-MM-DD'),
      page: 1,
      limit: 8,
    });
  }

  const adminPath = user ? getLandingPath(user.ten_vai_tro) : '/login';

  return (
    <div className="landing-page">
      <header className="landing-header">
        <div className="landing-header-inner">
          <a className="landing-logo" href="#top" aria-label="Mikey Bus - về đầu trang">
            <span className="landing-logo-mark">M</span>
            <span>
              <strong>Mikey Bus</strong>
              <small>Đặt vé liên tỉnh</small>
            </span>
          </a>

          <nav className="landing-nav" aria-label="Điều hướng Landing Page">
            <a href="#tra-cuu">Tra cứu chuyến</a>
            <a href="#tuyen-pho-bien">Tuyến phổ biến</a>
            <a href="#doi-xe">Đội xe</a>
            <a href="#chi-nhanh">Chi nhánh</a>
            <a href="#tai-ung-dung">Tải ứng dụng</a>
          </nav>

          <Button className="landing-header-action" type="primary" size="large" href={adminPath}>
            {user ? 'Vào trang quản trị' : 'Đăng nhập nhân sự'}
            <ArrowRightOutlined />
          </Button>
        </div>
      </header>

      <main id="top">
        <section className="landing-hero" id="tra-cuu">
          <div className="landing-hero-glow landing-hero-glow-a" />
          <div className="landing-hero-glow landing-hero-glow-b" />
          <div className="landing-hero-inner">
            <div className="landing-hero-copy">
              <Tag className="landing-eyebrow" bordered={false}>
                <ThunderboltFilled /> Đặt vé nhanh · Vé điện tử QR
              </Tag>
              <h1>
                Đi muôn nơi,
                <br />
                <span>chủ động hành trình.</span>
              </h1>
              <p>
                Mikey Bus kết nối TP.HCM với Đà Lạt, Vũng Tàu, Cần Thơ và Nha Trang. Tra cứu chuyến
                thật, chọn ghế realtime và nhận vé QR ngay trên ứng dụng.
              </p>
              <div className="landing-hero-stats">
                <div>
                  <strong>{routeCount}</strong>
                  <span>Tuyến đang mở</span>
                </div>
                <div>
                  <strong>{branchCount}</strong>
                  <span>Chi nhánh phòng vé</span>
                </div>
                <div>
                  <strong>{vehicle.seats}</strong>
                  <span>Chỗ ngồi {vehicle.name}</span>
                </div>
              </div>
            </div>

            <div className="landing-search-card">
              <div className="landing-search-heading">
                <span className="landing-search-icon">
                  <SearchOutlined />
                </span>
                <div>
                  <h2>Tìm chuyến xe</h2>
                  <p>Chọn hành trình, xem chuyến còn chỗ trong vài giây.</p>
                </div>
              </div>

              <div className="landing-search-form">
                <label>
                  <span>Điểm đi</span>
                  <Select
                    value={departure}
                    onChange={setDeparture}
                    options={provinceOptions.map((province) => ({
                      value: province,
                      label: province,
                    }))}
                    showSearch
                  />
                </label>
                <label>
                  <span>Điểm đến</span>
                  <Select
                    value={destination}
                    onChange={setDestination}
                    options={provinceOptions.map((province) => ({
                      value: province,
                      label: province,
                    }))}
                    showSearch
                  />
                </label>
                <label>
                  <span>Ngày đi</span>
                  <DatePicker
                    value={travelDate}
                    format="DD/MM/YYYY"
                    allowClear={false}
                    disabledDate={(current) =>
                      current !== null && current !== undefined && current < dayjs().startOf('day')
                    }
                    onChange={(value) => value && setTravelDate(value)}
                  />
                </label>
                <Button
                  type="primary"
                  size="large"
                  icon={<SearchOutlined />}
                  onClick={handleSearch}
                >
                  Tìm chuyến
                </Button>
              </div>

              {formError ? <Alert type="warning" showIcon message={formError} /> : null}

              <div className="landing-search-note">
                <CheckCircleFilled /> Giữ ghế realtime chống trùng chỗ
                <span />
                <WalletOutlined /> Thanh toán VNPAY hoặc tiền mặt
              </div>
            </div>
          </div>

          {submittedFilters ? (
            <div className="landing-search-results" aria-live="polite">
              <div className="landing-results-heading">
                <div>
                  <span className="landing-section-kicker">Kết quả tra cứu</span>
                  <h2>
                    {departure} <ArrowRightOutlined /> {destination}
                  </h2>
                  <p>
                    {formatDate(travelDate.toISOString())} · {trips.length} chuyến phù hợp
                  </p>
                </div>
                <Button type="link" href="#tai-ung-dung">
                  Tải app để chọn ghế <ArrowRightOutlined />
                </Button>
              </div>

              {tripsQuery.isLoading ? (
                <div className="landing-skeleton-grid">
                  <Skeleton active />
                  <Skeleton active />
                  <Skeleton active />
                </div>
              ) : tripsQuery.isError ? (
                <Alert
                  type="error"
                  showIcon
                  message="Chưa tải được chuyến xe"
                  description="Backend đang bận hoặc mất kết nối. Vui lòng thử lại sau ít phút."
                  action={
                    <Button size="small" onClick={() => void tripsQuery.refetch()}>
                      Thử lại
                    </Button>
                  }
                />
              ) : trips.length === 0 ? (
                <Empty description="Chưa có chuyến phù hợp trong ngày đã chọn. Hãy thử ngày khác." />
              ) : (
                <div className="landing-trip-grid">
                  {trips.map((trip) => (
                    <article className="landing-trip-card" key={trip.ma_chuyen}>
                      <div className="landing-trip-top">
                        <span className="landing-trip-time">
                          {formatTime(trip.thoi_gian_xuat_ben)}
                        </span>
                        <Tag color="orange">#{trip.ma_chuyen}</Tag>
                      </div>
                      <h3>{trip.ten_tuyen}</h3>
                      <div className="landing-trip-meta">
                        <span>
                          <CalendarOutlined /> {formatDate(trip.thoi_gian_xuat_ben)}
                        </span>
                        <span>
                          <ClockCircleOutlined /> Đến {formatTime(trip.thoi_gian_den_du_kien)}
                        </span>
                        <span>
                          <MobileOutlined /> {trip.ten_loai_xe}
                        </span>
                        <span>
                          <CheckCircleFilled /> Còn {formatNumber(trip.so_ghe_trong)} ghế
                        </span>
                      </div>
                      <PriceBlock trip={trip} />
                      <Button type="primary" block href="#tai-ung-dung">
                        Tải ứng dụng để chọn ghế &amp; thanh toán VNPAY
                        <ArrowRightOutlined />
                      </Button>
                    </article>
                  ))}
                </div>
              )}
            </div>
          ) : null}
        </section>

        <section className="landing-section" id="tuyen-pho-bien">
          <div className="landing-section-heading">
            <div>
              <span className="landing-section-kicker">Mạng lưới tuyến</span>
              <h2>4 tuyến trọng điểm, kết nối liền mạch</h2>
              <p>Chạm vào một tuyến để điền nhanh vào khung tra cứu phía trên.</p>
            </div>
            <span className="landing-heading-mark">
              <GlobalOutlined />
            </span>
          </div>

          {routesQuery.isError ? (
            <Alert
              type="warning"
              showIcon
              message="Đang hiển thị thông tin tuyến mặc định"
              description="Không tải được dữ liệu tuyến từ Backend. Bạn vẫn có thể tra cứu chuyến khi kết nối lại."
            />
          ) : null}

          <div className="landing-route-grid">
            {featuredRoutes.map((route) => (
              <button
                type="button"
                key={route.province}
                className="landing-route-card"
                onClick={() => applyFeaturedRoute(route.province)}
              >
                <span className="landing-route-icon">
                  <EnvironmentOutlined />
                </span>
                <span className="landing-route-name">{route.title}</span>
                <span className="landing-route-sub">{route.subtitle}</span>
                <span className="landing-route-meta">
                  <span>
                    <ArrowRightOutlined /> {formatDistance(route.distance)}
                  </span>
                  <span>
                    <ClockCircleOutlined /> {formatDuration(route.duration)}
                  </span>
                </span>
                <span className="landing-route-cta">
                  Tra cứu tuyến này <ArrowRightOutlined />
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="landing-section landing-fleet-section" id="doi-xe">
          <div className="landing-fleet-copy">
            <span className="landing-section-kicker">Đội xe &amp; quy trình</span>
            <h2>
              Đi thoải mái,
              <br />
              lên xe chỉ với một mã QR.
            </h2>
            <p>
              Dòng xe <strong>{vehicle.name}</strong> với {formatNumber(vehicle.seats)} chỗ ngồi,{' '}
              {vehicle.floors} tầng được bố trí rõ ràng. Hệ thống giữ ghế realtime và đồng bộ trạng
              thái xe – chuyến, hạn chế tối đa trùng chỗ.
            </p>
            <div className="landing-fleet-points">
              <span>
                <CheckCircleFilled /> Ghế trống cập nhật realtime
              </span>
              <span>
                <CheckCircleFilled /> Vé điện tử QR ký số, không cần in giấy
              </span>
              <span>
                <CheckCircleFilled /> Thanh toán VNPAY hoặc tiền mặt linh hoạt
              </span>
            </div>
          </div>

          <div className="landing-steps">
            <div className="landing-step-card">
              <span className="landing-step-number">01</span>
              <SearchOutlined />
              <h3>Tra cứu &amp; chọn ghế</h3>
              <p>Tìm chuyến theo ngày, xem sơ đồ ghế và giữ chỗ trong thời gian giới hạn.</p>
            </div>
            <div className="landing-step-card">
              <span className="landing-step-number">02</span>
              <WalletOutlined />
              <h3>Thanh toán linh hoạt</h3>
              <p>Thanh toán VNPAY Sandbox hoặc chọn tiền mặt tại quầy khi đặt vé.</p>
            </div>
            <div className="landing-step-card">
              <span className="landing-step-number">03</span>
              <SafetyCertificateOutlined />
              <h3>Nhận vé QR &amp; lên xe</h3>
              <p>Tài xế quét QR đã ký số để xác nhận, vé đã soát sẽ được đánh dấu an toàn.</p>
            </div>
          </div>
        </section>

        <section className="landing-section landing-app-section" id="tai-ung-dung">
          <div className="landing-app-card">
            <div>
              <span className="landing-section-kicker landing-kicker-light">
                Ứng dụng Mikey Bus
              </span>
              <h2>Chọn ghế, thanh toán và lên xe ngay trên điện thoại.</h2>
              <p>
                Ứng dụng dành cho khách hàng và tài xế: tra cứu chuyến, giữ ghế realtime, nhận vé QR
                và soát vé trực tiếp tại cửa xe.
              </p>
              <div className="landing-app-badges">
                <span>
                  <MobileOutlined /> Khách hàng
                </span>
                <span>
                  <SafetyCertificateOutlined /> Tài xế
                </span>
              </div>
            </div>
            <div className="landing-download-box">
              {apkUrl ? (
                <Button type="primary" size="large" href={apkUrl} target="_blank" rel="noreferrer">
                  Tải file cài đặt Android (.apk) <ArrowRightOutlined />
                </Button>
              ) : (
                <div className="landing-download-pending">
                  <MobileOutlined />
                  <strong>Bản cài đặt Android đang được đóng gói</strong>
                  <span>Link APK sẽ được cập nhật khi bản build sẵn sàng.</span>
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="landing-section" id="chi-nhanh">
          <div className="landing-section-heading">
            <div>
              <span className="landing-section-kicker">Hệ thống phòng vé</span>
              <h2>6 chi nhánh, một hành trình liền mạch</h2>
              <p>Đón trả tại các bến xe và phòng vé Mikey Bus trên toàn tuyến.</p>
            </div>
            <span className="landing-heading-mark">
              <EnvironmentOutlined />
            </span>
          </div>

          {branchesQuery.isLoading ? (
            <div className="landing-branch-grid">
              <Skeleton active />
              <Skeleton active />
              <Skeleton active />
            </div>
          ) : branchesQuery.isError ? (
            <Alert
              type="warning"
              showIcon
              message="Chưa tải được danh sách chi nhánh"
              description="Vui lòng liên hệ hotline để được hỗ trợ."
            />
          ) : branches.length === 0 ? (
            <Empty description="Danh sách chi nhánh đang được cập nhật." />
          ) : (
            <div className="landing-branch-grid">
              {branches.map((branch: Branch) => (
                <article className="landing-branch-card" key={branch.ma_chi_nhanh}>
                  <Tag color="orange">{branch.tinh_thanh}</Tag>
                  <h3>{branch.ten_chi_nhanh}</h3>
                  <p>
                    <EnvironmentOutlined /> {branch.dia_chi}
                  </p>
                  <a href={'tel:' + branch.so_dien_thoai}>
                    <PhoneOutlined /> {branch.so_dien_thoai}
                  </a>
                </article>
              ))}
            </div>
          )}
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-footer-inner">
          <div>
            <div className="landing-logo landing-logo-footer">
              <span className="landing-logo-mark">M</span>
              <span>
                <strong>Mikey Bus</strong>
                <small>Đặt vé liên tỉnh</small>
              </span>
            </div>
            <p>
              Nền tảng đặt vé xe khách liên tỉnh với ghế ngồi realtime, vé QR và thanh toán trực
              tuyến.
            </p>
          </div>
          <div className="landing-footer-links">
            <a href="#tra-cuu">Tra cứu chuyến</a>
            <a href="#tuyen-pho-bien">Tuyến phổ biến</a>
            <a href="#chi-nhanh">Chi nhánh</a>
            <a href={adminPath}>{user ? 'Vào quản trị' : 'Đăng nhập nhân sự'}</a>
          </div>
          <div className="landing-footer-contact">
            <span>
              <MailOutlined /> admin@mikeybus.vn
            </span>
            <span>
              <PhoneOutlined /> 0900 000 000
            </span>
            <span>
              <EnvironmentOutlined /> TP. Hồ Chí Minh, Việt Nam
            </span>
          </div>
        </div>
        <div className="landing-footer-bottom">
          <span>
            © {new Date().getFullYear()} Mikey Bus. Đồ án tốt nghiệp hệ thống đặt vé xe liên tỉnh.
          </span>
          <span>Thiết kế cho hành trình nhẹ nhàng hơn.</span>
        </div>
      </footer>
    </div>
  );
}
