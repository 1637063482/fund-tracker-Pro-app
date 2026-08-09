// 数据归档 V2 导出：生成 JSON 证据包、XLSX 分析工作簿与 Markdown 摘要
import { ARCHIVE_SCHEMA_VERSION_V2 } from './domain';
import { canonicalStringify, hashArchiveValue } from './manifest';

const XLSX_TEXT_CHUNK_SIZE = 30000;
const asJsonCell = value => value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value);
const chunkText = (text, size = XLSX_TEXT_CHUNK_SIZE) => {
  const chunks = [];
  for (let offset = 0; offset < text.length; offset += size) chunks.push(text.slice(offset, offset + size));
  return chunks.length > 0 ? chunks : [''];
};

export const buildRawPayloadFiles = ({ dayKey, records = [] } = {}, thresholdBytes = 200000) => records.flatMap((record) => {
  if (!Object.prototype.hasOwnProperty.call(record, 'rawPayload')) return [];
  const content = canonicalStringify(record.rawPayload);
  const bytes = new TextEncoder().encode(content).length;
  if (bytes < thresholdBytes) return [];
  return [{ filename: `${dayKey}-${record.recordId}-raw.json`, content, bytes, rawHash: record.rawHash || hashArchiveValue(content), recordId: record.recordId }];
});

export const buildJsonEvidencePack = ({ dayKey, manifest = {}, records = [], storageMetrics = null } = {}) => {
  const rawFiles = buildRawPayloadFiles({ dayKey, records });
  const rawByRecord = new Map(rawFiles.map(file => [file.recordId, file]));
  return ({
  schemaVersion: ARCHIVE_SCHEMA_VERSION_V2,
  exportedAt: new Date().toISOString(),
  dayKey,
  purpose: '复盘、审计与研究数据积累',
  manifest,
  records: records.map((record) => {
    const rawFile = rawByRecord.get(record.recordId);
    if (!rawFile) return record;
    const rest = { ...record };
    delete rest.rawPayload;
    return { ...rest, rawPayloadRef: { filename: rawFile.filename, bytes: rawFile.bytes, rawHash: rawFile.rawHash } };
  }),
  storageMetrics,
  });
};

export const buildEvidenceWorkbook = async ({ dayKey, manifest = {}, records = [], storageMetrics = {} } = {}) => {
  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();
  const append = (name, rows) => XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows.length ? rows : [{ 说明: '暂无数据' }]), name);
  const serializedRecords = records.map(record => ({ record, data: asJsonCell(record.data) }));
  append('清单', [{ 归档日: dayKey, ...manifest }]);
  append('记录', serializedRecords.map(({ record, data }) => ({ 记录ID: record.recordId, 数据域: record.domainId || record.kind, 状态: record.quality?.status || record.status, 抓取时间: record.capturedAt, 数据长度: data.length, 数据位置: '记录数据工作表', 原始哈希: record.rawHash || '' })));
  append('记录数据', serializedRecords.flatMap(({ record, data }) => {
    const chunks = chunkText(data);
    return chunks.map((content, index) => ({ 记录ID: record.recordId, 片段序号: index + 1, 片段总数: chunks.length, 数据片段: content }));
  }));
  append('质量问题', records.flatMap(record => (record.quality?.issues || []).map(issue => ({ 记录ID: record.recordId, 数据域: record.domainId || record.kind, 字段: issue.fieldId, 状态: issue.status, 原因: issue.reason || '' }))));
  append('来源证据', records.map(record => ({ 记录ID: record.recordId, 来源: record.source || record.provenance?.source, 来源地址: record.sourceUrl || record.provenance?.sourceUrl, 适配器版本: record.provenance?.adapterVersion, 配置版本: record.provenance?.profileVersion, 模式版本: record.provenance?.schemaVersion, 运行路径: record.provenance?.runtimeRoute })));
  append('存储度量', [{ ...storageMetrics }]);
  return workbook;
};

export const writeEvidenceWorkbook = async (bundle, filename = `${bundle.dayKey}-data-archive.xlsx`) => {
  const XLSX = await import('xlsx');
  XLSX.writeFile(await buildEvidenceWorkbook(bundle), filename);
};

export const buildMarkdownSummary = ({ dayKey, manifest = {}, records = [] } = {}) => [
  '# 数据归档证据摘要',
  '',
  `- 归档日：${dayKey || '未知'}`,
  `- 正式状态：${manifest.lifecycleStatus || '未知'}`,
  `- 清单哈希：${manifest.manifestHash || '暂无'}`,
  `- 记录数：${records.length}`,
  '- 用途：复盘、审计与研究数据积累',
  '',
  ...records.map(record => `- ${record.domainId || record.kind || record.recordId}：${record.quality?.status || record.status || 'UNKNOWN'}`),
].join('\n');
