# 正式归档采用不可变版本和两阶段发布

数据归档必须能证明某个收盘版本保存了什么，也必须避免部分写入被界面误报为成功。因此正式版本一经发布不再原地修改或物理删除；保存先写入 STAGING 清单和记录，校验数量与哈希后再把交易日的 `activeOfficialVersionId` 切换到新版本，失败则保留为 SAVE_FAILED，同日重归档把旧版本标记为 SUPERSEDED，纠错使用带原因的 VOIDED。

## Consequences

- Firestore 中保留完整版本链，存储增长通过度量和后续冷存储策略控制，不能静默删减证据。
- 读取默认只解析活动正式版本，审计界面可以查看 SUPERSEDED、VOIDED 和 SAVE_FAILED。
- 现有 `data_archive.v1` 五日数据只读兼容并标记 `LEGACY_PARTIALLY_VERIFIED`，不伪造缺失的原始证据。
