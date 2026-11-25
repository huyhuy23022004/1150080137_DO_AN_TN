-- Yeu cau dat lai mat khau bang OTP gui qua email
CREATE TABLE IF NOT EXISTS `yeu_cau_dat_lai_mat_khau` (
    `ma_yeu_cau` BIGINT AUTO_INCREMENT PRIMARY KEY,
    `ma_nguoi_dung` BIGINT NOT NULL,
    `email` VARCHAR(100) NOT NULL,
    `otp_hash` CHAR(64) NOT NULL,
    `so_lan_nhap_sai` TINYINT UNSIGNED NOT NULL DEFAULT 0,
    `het_han_luc` DATETIME NOT NULL,
    `da_su_dung_luc` DATETIME NULL,
    `ip_yeu_cau` VARCHAR(45) NULL,
    `tao_luc` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    KEY `idx_yeucaudatlai_nguoidung` (`ma_nguoi_dung`, `da_su_dung_luc`, `het_han_luc`),
    KEY `idx_yeucaudatlai_email_tao` (`email`, `tao_luc`),
    CONSTRAINT `fk_yeucaudatlai_nguoidung`
        FOREIGN KEY (`ma_nguoi_dung`) REFERENCES `nguoi_dung` (`ma_nguoi_dung`) ON DELETE CASCADE
) ENGINE=InnoDB COMMENT='Yeu cau dat lai mat khau bang OTP email';
