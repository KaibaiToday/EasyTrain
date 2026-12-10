-- 清理死表：option_orders 是旧版「选项随机顺序落库」的遗留，
-- 现行代码只删不写（清理语句已随本次移除），无任何读取方。
DROP TABLE IF EXISTS option_orders;