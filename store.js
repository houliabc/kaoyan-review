'use strict';

/*
 * store.js —— 纯逻辑：把一条「每日复盘」条目插入 / 更新到 Markdown 文本的正确位置。
 * 不依赖 Node 之外的东西，方便单独测试。
 *
 * 目标文档结构约定：
 *   # 5月 / # 6月 / # 7月 / # 8月       —— 月份分组
 *   ## 6.20 / ## 8.5周三 / ## 8.28——倒计时113天 —— 每日条目（## 月.日[备注]）
 */

var MONTH_RE = /^#\s*(\d{1,2})\s*月\s*$/;
var DAY_RE = /^##\s*(\d{1,2})\.(\d{1,2})\s*(.*)$/;

/*
 * @param {string} text  原始 Markdown 全文
 * @param {number} month 目标月份（1-12）
 * @param {number} day   目标日期（1-31）
 * @param {string} block 要写入的条目块（形如 "## 8.29——倒计时112天\n正文..."，可含多行）
 * @returns {string} 更新后的全文
 */
function upsertEntry(text, month, day, block) {
  var lines = text.split(/\r?\n/);
  var blockLines = block.split(/\r?\n/);

  // 1) 定位所有月份标题行
  var monthLines = [];
  for (var i = 0; i < lines.length; i++) {
    var m = lines[i].match(MONTH_RE);
    if (m) monthLines.push({ month: parseInt(m[1], 10), index: i });
  }
  var mi = -1;
  for (var k = 0; k < monthLines.length; k++) {
    if (monthLines[k].month === month) { mi = k; break; }
  }

  // 1a) 月份不存在：新建月份段，按月份升序插入
  if (mi === -1) {
    var newMonthBlock = ['# ' + month + '月', ''].concat(blockLines, ['']);
    var insertAt = lines.length;
    for (var a = 0; a < monthLines.length; a++) {
      if (monthLines[a].month > month) { insertAt = monthLines[a].index; break; }
    }
    // 若插在文件末尾且原文最后无空行，先补一个空行保证分隔
    lines.splice(insertAt, 0, ...newMonthBlock);
    return lines.join('\n');
  }

  // 2) 月份存在：确定该月份段落范围 [monthStart, monthEnd)
  var monthStart = monthLines[mi].index;
  var monthEnd = (mi + 1 < monthLines.length) ? monthLines[mi + 1].index : lines.length;

  // 3) 收集该月份段落内的所有条目行
  var entryLines = [];
  for (var j = monthStart + 1; j < monthEnd; j++) {
    var d = lines[j].match(DAY_RE);
    if (d) entryLines.push({ day: parseInt(d[2], 10), index: j });
  }

  // 4) 同日已存在 → 覆盖该条目块
  for (var s = 0; s < entryLines.length; s++) {
    if (entryLines[s].day === day) {
      var end = monthEnd;
      if (s + 1 < entryLines.length) end = entryLines[s + 1].index;
      lines.splice(entryLines[s].index, end - entryLines[s].index, ...blockLines, '');
      return lines.join('\n');
    }
  }

  // 5) 不存在 → 按日期升序插入到正确位置
  var insertIdx = monthEnd;
  for (var t = 0; t < entryLines.length; t++) {
    if (entryLines[t].day > day) { insertIdx = entryLines[t].index; break; }
  }
  lines.splice(insertIdx, 0, ...blockLines, '');
  return lines.join('\n');
}

module.exports = { upsertEntry: upsertEntry, MONTH_RE: MONTH_RE, DAY_RE: DAY_RE };
