#!/usr/bin/env python3
"""
把若依 WMS 的 MySQL 导出 SQL 转换为 D1 / SQLite 兼容格式。
保留所有表结构与 INSERT 种子数据。
用法: python3 db/convert.py <wms.sql> > db/schema.sql
"""
import re
import sys

sql = open(sys.argv[1], encoding="utf-8").read()

# 1. 去掉 MySQL 会话/注释语句
sql = re.sub(r"/\*![\s\S]*?;", "", sql)
sql = re.sub(r"SET\s+(FOREIGN_KEY_CHECKS|NAMES|TIME_ZONE|SQL_MODE|AUTOCOMMIT|@OLD\w+)\s*=?\s*[^;]*;", "", sql, flags=re.I)

# 2. 类型简化
#    bigint(雪花ID) -> TEXT：JS 的 Number 无法精确表示 >2^53 的雪花ID，
#    用 TEXT 存储可避免 D1 返回时丢精度（末尾变 00）。
sql = re.sub(r"\bbigint\(\d+\)", "TEXT", sql, flags=re.I)
sql = re.sub(r"\b(int|tinyint|smallint|mediumint)\(\d+\)", "INTEGER", sql, flags=re.I)
sql = re.sub(r"\bdatetime\(\d+\)", "TEXT", sql, flags=re.I)
sql = re.sub(r"\bdecimal\([\d, ]+\)", "REAL", sql, flags=re.I)
sql = re.sub(r"\bvarchar\(\d+\)", "TEXT", sql, flags=re.I)
sql = re.sub(r"\bchar\(\d+\)", "TEXT", sql, flags=re.I)
sql = re.sub(r"\blongtext\b", "TEXT", sql, flags=re.I)

# 3. 表尾 AUTO_INCREMENT = n（整段去掉，含前面的 ")" 附近）
sql = re.sub(r"AUTO_INCREMENT\s*=\s*\d+\s*", "", sql, flags=re.I)
# 字段内 AUTO_INCREMENT 去掉（SQLite 用 INTEGER PRIMARY KEY 自增）
sql = re.sub(r"\s+AUTO_INCREMENT\b", "", sql, flags=re.I)

# 4. 表内 UNIQUE INDEX `name`(...) -> UNIQUE(...)
sql = re.sub(r"UNIQUE\s+INDEX\s+`?\w+`?\s*\(([^)]*)\)", r"UNIQUE(\1)", sql, flags=re.I)
# 5. 表内普通 INDEX `name`(...) , -> 删除整行（SQLite 不支持表内普通索引定义）
#    逐行过滤，避免正则边界问题
_lines = []
for _line in sql.split("\n"):
    if re.match(r"^\s*INDEX\s+`?\w+`?\s*\(", _line, flags=re.I):
        continue
    _lines.append(_line)
sql = "\n".join(_lines)

# 6. 表选项残留
sql = re.sub(r"COMMENT\s*=?\s*'[^']*'", "", sql, flags=re.I)
sql = re.sub(r"ENGINE\s*=\s*\w+", "", sql, flags=re.I)
sql = re.sub(r"ROW_FORMAT\s*=\s*\w+", "", sql, flags=re.I)
sql = re.sub(r"CHARACTER SET\s*=?\s*\w+", "", sql, flags=re.I)
sql = re.sub(r"COLLATE\s*=?\s*\w+", "", sql, flags=re.I)
sql = re.sub(r"USING\s+BTREE", "", sql, flags=re.I)

# 7. 修复表尾残留: ") = n" -> ")"；",\n) ;" -> "\n);"；") ;" -> ");"
sql = re.sub(r"\)\s*=\s*\d+\s*", ")", sql)
sql = re.sub(r",\s*\n\s*\)\s*;", "\n);", sql)
sql = re.sub(r"\)\s*;", ");", sql)

# 8. MySQL 十六进制字面量 0xE6.. -> SQLite blob X'E6..'
sql = re.sub(r"\b0x([0-9A-Fa-f]{8,})\b", r"X'\1'", sql)

# 9. 清理多余空白与空行
sql = re.sub(r"[ \t]+\n", "\n", sql)
sql = re.sub(r"\n{3,}", "\n\n", sql)

sys.stdout.write(sql)
