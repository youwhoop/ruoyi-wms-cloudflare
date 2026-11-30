-- ============================================================
-- 若依 WMS 云改造补丁（在 schema.sql 之后执行）
-- ============================================================

-- 1) 密码哈希改为 SHA-256（Workers Web Crypto 可验证）
--    默认账号: admin / admin123   和   ck / admin123
--    生产环境请务必修改密码！
UPDATE `sys_user` SET `password` = '240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9' WHERE `user_name` IN ('admin','ck');

-- 2) 确保所有用户处于正常状态（源数据 status 语义不一致）
UPDATE `sys_user` SET `status` = '0' WHERE `status` IS NULL OR `status` != '0';

-- 3) 菜单状态统一为若依前端约定（status=0 正常，visible=0 显示）
--    源数据 status 全为 '1'、visible 多为 '1'，与若依前端语义相反，这里翻转
UPDATE `sys_menu` SET `status` = '0';
UPDATE `sys_menu` SET `visible` = CASE WHEN `visible`='1' THEN '0' ELSE '1' END;
