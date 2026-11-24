-- =============================================================================
-- 003_refunds_workforce_payroll.sql
-- Hoàn tiền, ca làm việc và bảng lương nhân sự.
-- =============================================================================

ALTER TABLE `don_dat_ve`
    ADD COLUMN `so_tien_hoan` DECIMAL(12,2) NOT NULL DEFAULT 0
        COMMENT 'Tổng tiền đã hoàn cho đơn' AFTER `tong_tien`,
    ADD COLUMN `ly_do_hoan` VARCHAR(500) NULL AFTER `so_tien_hoan`,
    ADD COLUMN `thoi_gian_hoan` DATETIME NULL AFTER `ly_do_hoan`,
    ADD COLUMN `nguoi_hoan` BIGINT NULL AFTER `thoi_gian_hoan`,
    ADD CONSTRAINT `fk_dondatve_nguoihoan`
        FOREIGN KEY (`nguoi_hoan`) REFERENCES `nguoi_dung` (`ma_nguoi_dung`) ON DELETE SET NULL;

CREATE TABLE `ca_lam_viec` (
    `ma_ca` BIGINT AUTO_INCREMENT PRIMARY KEY,
    `ma_nguoi_dung` BIGINT NOT NULL,
    `ngay_lam` DATE NOT NULL,
    `loai_ca` VARCHAR(10) NOT NULL COMMENT 'SANG, CHIEU, TOI',
    `so_gio` DECIMAL(5,2) NOT NULL DEFAULT 8.00,
    `trang_thai` VARCHAR(20) NOT NULL DEFAULT 'DA_CHAM_CONG' COMMENT 'DA_CHAM_CONG, VANG',
    `ghi_chu` VARCHAR(255) NULL,
    `thoi_gian_tao` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY `uk_calamviec_nguoi_ngay_ca` (`ma_nguoi_dung`, `ngay_lam`, `loai_ca`),
    KEY `idx_calamviec_ngay` (`ngay_lam`),
    KEY `idx_calamviec_trangthai` (`trang_thai`),
    CONSTRAINT `fk_calamviec_nguoidung`
        FOREIGN KEY (`ma_nguoi_dung`) REFERENCES `nguoi_dung` (`ma_nguoi_dung`) ON DELETE CASCADE
) ENGINE=InnoDB COMMENT='Phân ca và chấm công nhân viên, tài xế';

CREATE TABLE `bang_luong` (
    `ma_luong` BIGINT AUTO_INCREMENT PRIMARY KEY,
    `ma_nguoi_dung` BIGINT NOT NULL,
    `thang` TINYINT NOT NULL,
    `nam` SMALLINT NOT NULL,
    `luong_co_ban` DECIMAL(12,2) NOT NULL DEFAULT 0,
    `so_ca_lam` INT NOT NULL DEFAULT 0,
    `tien_luong_ca` DECIMAL(12,2) NOT NULL DEFAULT 0,
    `so_chuyen_hoan_thanh` INT NOT NULL DEFAULT 0,
    `phu_cap_chuyen` DECIMAL(12,2) NOT NULL DEFAULT 0,
    `thuong_doanh_so` DECIMAL(12,2) NOT NULL DEFAULT 0,
    `tong_thu_nhap` DECIMAL(12,2) NOT NULL DEFAULT 0 COMMENT 'Gross',
    `thue_tncn` DECIMAL(12,2) NOT NULL DEFAULT 0,
    `thuc_linh` DECIMAL(12,2) NOT NULL DEFAULT 0 COMMENT 'Net',
    `trang_thai_chi_tra` VARCHAR(30) NOT NULL DEFAULT 'CHUA_CHI' COMMENT 'CHUA_CHI, DA_CHI',
    `thoi_gian_tao` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    `thoi_gian_cap_nhat` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY `uk_bangluong_nguoi_ky` (`ma_nguoi_dung`, `thang`, `nam`),
    KEY `idx_bangluong_ky` (`nam`, `thang`),
    CONSTRAINT `fk_bangluong_nguoidung`
        FOREIGN KEY (`ma_nguoi_dung`) REFERENCES `nguoi_dung` (`ma_nguoi_dung`) ON DELETE CASCADE
) ENGINE=InnoDB COMMENT='Bảng lương tháng/năm của nhân sự';
