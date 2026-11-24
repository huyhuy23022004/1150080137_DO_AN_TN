-- =============================================================================
-- 005_payroll_config.sql
-- Cấu hình lương theo thời gian, snapshot lương và điều chỉnh thủ công.
-- =============================================================================

CREATE TABLE `cau_hinh_luong` (
    `ma_cau_hinh` BIGINT AUTO_INCREMENT PRIMARY KEY,
    `ma_vai_tro` INT NULL,
    `ma_nguoi_dung` BIGINT NULL,
    `luong_co_ban` DECIMAL(12,2) NOT NULL DEFAULT 0,
    `tien_luong_gio` DECIMAL(12,2) NOT NULL DEFAULT 0,
    `phu_cap_chuyen` DECIMAL(12,2) NOT NULL DEFAULT 0,
    `ty_le_hoa_hong` DECIMAL(5,4) NOT NULL DEFAULT 0,
    `giam_tru_tncn` DECIMAL(12,2) NOT NULL DEFAULT 0,
    `ngay_hieu_luc` DATE NOT NULL,
    `ghi_chu` VARCHAR(255) NULL,
    `nguoi_tao` BIGINT NULL,
    `thoi_gian_tao` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    KEY `idx_cauhinhluong_vaitro_hieuLuc` (`ma_vai_tro`, `ngay_hieu_luc`),
    KEY `idx_cauhinhluong_nguoidung_hieuLuc` (`ma_nguoi_dung`, `ngay_hieu_luc`),
    CONSTRAINT `fk_cauhinhluong_vaitro`
        FOREIGN KEY (`ma_vai_tro`) REFERENCES `vai_tro` (`ma_vai_tro`) ON DELETE CASCADE,
    CONSTRAINT `fk_cauhinhluong_nguoidung`
        FOREIGN KEY (`ma_nguoi_dung`) REFERENCES `nguoi_dung` (`ma_nguoi_dung`) ON DELETE CASCADE,
    CONSTRAINT `fk_cauhinhluong_nguoitao`
        FOREIGN KEY (`nguoi_tao`) REFERENCES `nguoi_dung` (`ma_nguoi_dung`) ON DELETE SET NULL
) ENGINE=InnoDB COMMENT='Cấu hình lương theo vai trò hoặc nhân sự, có ngày hiệu lực';

ALTER TABLE `bang_luong`
    ADD COLUMN `ma_cau_hinh` BIGINT NULL AFTER `nam`,
    ADD COLUMN `don_gia_gio` DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER `tien_luong_ca`,
    ADD COLUMN `muc_phu_cap_chuyen` DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER `phu_cap_chuyen`,
    ADD COLUMN `ty_le_hoa_hong` DECIMAL(5,4) NOT NULL DEFAULT 0 AFTER `thuong_doanh_so`,
    ADD COLUMN `giam_tru_tncn` DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER `thue_tncn`,
    ADD COLUMN `phu_cap_them` DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER `giam_tru_tncn`,
    ADD COLUMN `khau_tru` DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER `phu_cap_them`,
    ADD COLUMN `ghi_chu_dieu_chinh` VARCHAR(255) NULL AFTER `khau_tru`,
    ADD COLUMN `nguoi_dieu_chinh` BIGINT NULL AFTER `ghi_chu_dieu_chinh`,
    ADD COLUMN `thoi_gian_dieu_chinh` DATETIME NULL AFTER `nguoi_dieu_chinh`,
    ADD CONSTRAINT `fk_bangluong_cauhinh`
        FOREIGN KEY (`ma_cau_hinh`) REFERENCES `cau_hinh_luong` (`ma_cau_hinh`) ON DELETE SET NULL,
    ADD CONSTRAINT `fk_bangluong_nguoidieuchinh`
        FOREIGN KEY (`nguoi_dieu_chinh`) REFERENCES `nguoi_dung` (`ma_nguoi_dung`) ON DELETE SET NULL;
