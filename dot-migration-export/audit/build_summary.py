# 以最终覆盖和模块回执生成准确审计摘要；统计口径不混淆。
from pathlib import Path
import json
from collections import Counter
ROOT=Path(__file__).resolve().parents[2];OUT=ROOT/'dot-migration-export'
def load(name):return json.loads((OUT/name).read_text(encoding='utf-8-sig'))
def main():
    b=load('audit/baseline.json');c=load('audit/coverage-report.json');d=load('03_DATA_SOURCE_REGISTRY.json');a=load('audit/ai_receipt.json');e=load('10_ENTITY_SCHEMAS.json');q=load('schemas/quantitative-methods.json');prompts=load('prompts/manifest.json')
    defs=e['$defs'];observed=[k for k in defs if k.startswith('observed')];migration=[k for k in defs if k.startswith('migration')]
    archive_defs=[k for k in defs if k.startswith('archive__')];telemetry_defs=[k for k in defs if k.startswith('telemetry__')]
    shared_count=len(defs)-len(observed)-len(migration)-len(archive_defs)-len(telemetry_defs)
    sources=d['sources'];providers=sorted({str(x.get('provider','UNKNOWN')) for x in sources});catalog=load('07_TOOL_CATALOG.json')
    status_counts=dict(Counter(x.get('implementationStatus',x.get('status','UNSPECIFIED')) for x in sources))
    tests=load('audit/data_receipt.json'); test_info=tests.get('tests',tests.get('validation',[]))
    stats={'source_registry_records':len(sources),'provider_labels':len(providers),'provider_label_definition':'注册表provider文本去重；别名/聚合层可能重叠，不等于独立权威机构数','ai_tool_schemas':catalog['definitionCount'],'ai_handlers':catalog['handlerCount'],'quantitative_methods':q['count'],'observed_structure_definitions':len(observed),'migration_structure_definitions':len(migration),'archive_domain_definitions':len(archive_defs),'telemetry_domain_definitions':len(telemetry_defs),'shared_schema_definitions':shared_count,'schema_total_definitions':len(defs),'rendered_static_active_prompt_files':6,'original_active_artifacts':20,'legacy_prompt_artifacts':4,'runtime_support_source_files':prompts['runtime_support_source_files'],'coverage':c['counts']}
    stats['data_source_status_counts']=status_counts
    status_table='\n'.join('| '+str(k).replace('|','/')+' | '+str(v)+' |' for k,v in sorted(status_counts.items()))
    (OUT/'audit/extraction-counts.json').write_text(json.dumps(stats,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    text=f'''# 审计摘要

本次已生成独立`dot-migration-export`知识包，审计当前本地工作区，不改变原应用业务逻辑。最终机器结构、源码基线和敏感模式核验结果见`audit/export-validation.json`；打包文件及hash见`audit/package-manifest.json`与仓库根ZIP摘要。

## 版本、范围与实际数量

- 提取日期：2026-12-10；展示时区Asia/Tokyo；精确基线时间`{b['captured_at']}`。
- 分支：`{b['branch']}`；HEAD：`{b['head']}`。
- 审计包括开始时已有未提交改动及指定范围内未跟踪源码，完整状态见`audit/baseline.json`的`preexisting_status_porcelain`。未提交Git、未推远程。
- 基线盘点并哈希 **{c['counts']['baseline_files']}** 个文件；允许范围内全内容词法扫描 **{c['counts']['eligible_text_files_scanned']}** 个；模块及主代理定向审阅实际读取 **{c['counts']['semantic_module_review_files']}** 个仓内文件（去重，含局部读取，不宣称逐行全审）；另自动提取 **{c['counts']['technical_history_bodies_extracted']}** 份历史报告技术正文，**{c['counts']['metadata_only_privacy_excluded']}** 个重复/潜在敏感派生物仅盘点元数据。逐文件层级见`audit/coverage-report.json`与history回执。
- 数据源/接口注册记录 **{len(sources)}** 条；provider标签去重 **{len(providers)}** 类，别名和代理/聚合层可能重叠，不当独立机构数量；记录粒度/库管理接口边界见03及其Schema。
- AI工具 **{catalog['definitionCount']}** 个Schema、**{catalog['handlerCount']}** 个匹配handler；实际暴露依provider/搜索开关/key变化，五场景为22–27个，单次分析模式无工具。
- 金融计算/估计/研究方法 **{q['count']}** 项；包含明确的旧便利函数与公式缺陷，不把未实现IR/真实筹码/风险贡献计为能力。
- Prompt原始导出：6个有效渲染文本、14个有效动态构造器/来源档案（合计20个active artifacts）、4个legacy原文/模板；另补{prompts['runtime_support_source_files']}个运行支持源文件，完整保存工具能力通知/序列化/条件工具返回模板。这是档案数量，不是独立策略数量。清单见prompts/manifest。
- 实体Schema共 **{len(defs)}** 个定义：{len(observed)}个原资产/记忆观察结构及嵌套payload、{len(migration)}个建议迁移结构、{len(archive_defs)}个归档域定义、{len(telemetry_defs)}个遥测域定义、{shared_count}个通用类型。域定义也含依赖类型，不当作独立业务对象数量；原实体与建议结构区分，不等同于已读取真实数据库实例。
- 追溯矩阵 **{c['counts']['traceability_rows']}** 行，覆盖数据入口、工具、算法、资产/记忆/自动化和关键规则；每行可追到源码或测试，建议/缺口有状态标记。

数据登记包含运行接口、库管理调用、代理、本地导入与未获取候选，不全是已启用API。按注册表原状态计数如下（均未做本轮在线认证）：

|实现状态|记录数|
|---|---:|
{status_table}

## 确认的核心行为

基金市值/账本/收益/目标计算、AI对话编排及工具循环、当前风险许可、备忘/待办/机会池/复核记录、归档V2和质量验证、Worker数据/规则报告、离线采集与研究基础层均有源码依据。旧F1–F4和机械矩阵已排除当前System Prompt，legacy仍存用于审计。工具名scoring和旧文档不能用来推断百分制仍生效。

Worker当前源码没有真实LLM推理调用；scheduled归档暂未恢复。前端初始/手动抓取与自动交易时段轮询不同。归档与LLM采集各自独立，但VR存在受限、认证用户范围、时点和正式版本检查的只读历史桥，不能把ADR独立性表述成绝无数据交点。

## 验证结果与边界

- 量化：8个现有JS测试文件49项通过；原仓研究/新闻Python28项通过。
- AI：9个现有JS测试文件120项通过；离线Schema/handler和暴露模拟一致。
- 资产/自动化：7个现有JS测试文件75项通过。默认fork池先遇EBADF启动错误，改串行thread池后同一选择通过，未改源代码。
- 数据：13个现有JS测试文件中12文件通过，124项通过、1跳过、1失败；Python18项通过。唯一JS失败为`marketSnapshotStatus.test.js`的2026-08 CPI/PMI fixture在2026-12-10 freshness判断下STALE，而旧预期为READY，源码复核与该原因一致。本次保留失败证据，不改原测试或实现。
- 证据恢复/遥测补审：22项专项测试最终通过；组合运行的恢复文件先遇aria-query/EBADF，未收集测试，随后单独运行8项通过；遥测14项通过。首轮环境错误未抹去。
- 独立算法：17条合成断言和24条复制的Python研究测试通过；这是可移植验证，复制测试不与原测试相加。各模块测试有重叠，以上分组数也不能相加冒充唯一测试总数。
- 没有线上端点、provider、Worker部署、生产Firestore、安全规则部署、通知成功率或Dot宿主能力实测。JSON/Schema通过也不代表真实生产数据已验证。

## 文档、代码与模型的主要冲突

1. AGENTS旧23工具/异步XIRR/集中App状态说明与当前27工具、同步useFundMetrics及拆分hooks/DAO不同。
2. 历史F1–F4、缺失中性、机械CIO矩阵与当前风险许可不同；legacy文本内部还留有F4固定权重与只作情景核验的矛盾。
3. Prompt声称复核记录等待确认，实际市场复核与机会可自动保存；自然语言只读没有裁剪全部写工具，机会来源read evidenceRefs校验也比正式复核宽。
4. 主力流的legacy `EASTMONEY_RAW_UNVERIFIED`标签与当前显式CNY/CNY_YI及合法观察READY分支并存；score/action仍禁用、license仍待审，几个维度不能混淆。f135–f140不是北向资金。
5. 数据归档与动态注入原则独立，但实际存在严格VR历史桥；认证helper/NOT_IMPLEMENTED promotion不能当成全部来源已在生产认证。
6. `maxDrawdownPct`部分路径实际为相对入场价的最低未来收益，不是标准峰谷MDD；ATR为EMA平滑；旧研究volatility为方差四次方根；横向对比管理费为类型近似。
7. Python研究风险许可与JS的DEFENSIVE禁增风险语义有差异；旧回测北向覆盖声明、缺失补0、估值代理及分钟历史存在限制。
8. Worker机械通知筛查仍存在（Q38/Q39），与已退出LLM的旧百分制分开；Worker分类、回购代理、期指字段和时间合同不能当自动交易依据。

## 迁移主要风险与处置

保留客观数据和计算合同、来源/时点/单位/版本、反证与复盘。取消强制旧总分、固定因子权重、机械买卖矩阵和定性微观熔断；历史经验改成可选研究工具和假说。将五档预算重构为用户硬上限内动态预算，保留风险审计与防频繁反转。

必须分开事实账本、建议、应用内确认、外部成交及到账；现有idleFunds没有在途状态，基金/现金双写非原子，余额截断不等于资金充足验证。备忘、报告、正式日期复核可能覆盖；旧JSON备份只含funds/settings且完整settings可含敏感项，OCR fallback凭据声明也已排除导出，不能照搬为安全迁移包。Worker使用固定KV键，部署隔离未证实。21补充遥测/恢复实际调用，22与细分Schema补充归档实体。

12%权益上限、稳健/债券核心、目标默认值、单只/类别阈值及历史WATCH规则不能自动视为本轮用户确认。17逐条区分字段来源、应用政策和待确认；实际目标、风险分母、含权定义、回撤/损失容忍、现金安排、禁投类别和通知自主范围需后续确认。本轮明确确认的是审计与迁移原则及实际交易由用户决定。

## 未完成/未确认事项及原因

本次没有获取真实资产数据或凭据；这是授权范围。未逐提交恢复Git历史曾删除的Prompt，历史档案只含工作树保留版本；未认证所有外部接口当前可用与许可；未重采集全部历史行情、复跑完整旧评分策略、完成统计显著性/成本后验证；未实施Dot工具、最终Prompt或部署；未修复业务缺陷和旧fixture。以上均显式记录，未用编造功能或测试填补。

历史技术正文的提取与当前差异见23及history；旧873通过、旧白名单或旧NAV缺陷都不计作本次结果。细节与证据分别见01–23、MASTER_CONTEXT、prompts、algorithms、schemas、examples及audit回执。交叉检查方法见audit/ACCEPTANCE_PROTOCOL.md；最终文件结构/敏感模式/字节哈希结果以export-validation和打包清单为准。
'''
    (OUT/'AUDIT_SUMMARY.md').write_text(text,encoding='utf-8')
    print(json.dumps(stats,ensure_ascii=False))
if __name__=='__main__':main()
