-- =============================================================================
-- 004_trip_cancellation_reason.sql
-- Bổ sung lý do và thời điểm hủy chuyến xe.
-- =============================================================================

SET @schema_name := DATABASE();

SET @column_exists := (
    SELECT COUNT(*)
    FROM `information_schema`.`COLUMNS`
    WHERE `TABLE_SCHEMA` = @schema_name
      AND `TABLE_NAME` = 'chuyen_xe'
      AND `COLUMN_NAME` = 'ly_do_huy'
);

SET @sql := IF(
    @column_exists = 0,
    'ALTER TABLE `chuyen_xe` ADD COLUMN `ly_do_huy` VARCHAR(255) NULL AFTER `trang_thai`',
    'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @column_exists := (
    SELECT COUNT(*)
    FROM `information_schema`.`COLUMNS`
    WHERE `TABLE_SCHEMA` = @schema_name
      AND `TABLE_NAME` = 'chuyen_xe'
      AND `COLUMN_NAME` = 'thoi_gian_huy'
);

SET @sql := IF(
    @column_exists = 0,
    'ALTER TABLE `chuyen_xe` ADD COLUMN `thoi_gian_huy` DATETIME NULL AFTER `ly_do_huy`',
    'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @index_exists := (
    SELECT COUNT(*)
    FROM `information_schema`.`STATISTICS`
    WHERE `TABLE_SCHEMA` = @schema_name
      AND `TABLE_NAME` = 'chuyen_xe'
      AND `INDEX_NAME` = 'idx_chuyenxe_trangthai_xuatben'
);

SET @sql := IF(
    @index_exists = 0,
    'ALTER TABLE `chuyen_xe` ADD INDEX `idx_chuyenxe_trangthai_xuatben` (`trang_thai`, `thoi_gian_xuat_ben`)',
    'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
