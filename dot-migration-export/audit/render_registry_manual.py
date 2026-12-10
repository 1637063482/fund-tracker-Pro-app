# 将最终机器注册表逐项渲染成LLM可直接阅读的完整手册附录，不补造字段。
from pathlib import Path
import json
OUT=Path(__file__).resolve().parents[1]
MARK='## 接口逐项手册（由最终注册表生成）'
LABELS={'provider':'提供平台','type':'来源/传输类型','urlTemplate':'完整URL或库管理模板','method':'请求方法/传输','params':'请求参数','headers':'必要请求头','authRequirements':'非敏感认证要求','response':'返回结构、字段、单位、时区、频率和历史范围','parsingAndDerivation':'解析与转换','fallbackCacheRetryMissing':'主备/重试/缓存/缺失处理','sourceRefs':'源码路径与行号','implementationStatus':'实现状态','verification':'源码/测试/实时验证状态','libraryFunction':'库函数','purpose':'用途','limitsAndRisks':'限制与风险','functionName':'函数名称'}
def main():
    registry=json.loads((OUT/'03_DATA_SOURCE_REGISTRY.json').read_text(encoding='utf-8'))
    p=OUT/'02_FINANCIAL_DATA_SOURCES.md';base=p.read_text(encoding='utf-8').split(MARK)[0].rstrip()
    lines=[base,'',MARK,'','本附录逐项保留03注册表的全部字段；没有另行推断接口行为。未固定的库管理HTTP、未验证限制、私有配置占位符仍按原状态保留。来源和测试引用均相对仓库根目录；本轮未做在线认证。','']
    for index,item in enumerate(registry['sources'],1):
        lines += [f"### {index}. {item['id']}",'']
        for key,value in item.items():
            if key=='id':continue
            lines += ['**'+LABELS.get(key,key)+'**','']
            if isinstance(value,str) and '\n' not in value:lines += [value,'']
            else:lines += ['```json',json.dumps(value,ensure_ascii=False,indent=2),'```','']
    p.write_text('\n'.join(lines),encoding='utf-8')
    print(json.dumps({'interfaces_rendered':len(registry['sources']),'manual_bytes':p.stat().st_size}))
if __name__=='__main__':main()
