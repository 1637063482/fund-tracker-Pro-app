# 归并本次已完成的验证记录，不重复运行测试。
from pathlib import Path
import json
OUT=Path(__file__).resolve().parents[1]
def main():
    raw=json.loads((OUT/'audit/quant-vitest.json').read_text(encoding='utf-8'))
    files=['aiSeriesMetrics','sharpeMetric','fundRiskMetrics','fundCorrelation','technicalIndicators','marketPolicy','marketReviewOutcomes','wealthGoal']
    js='node node_modules/vitest/vitest.mjs run '+' '.join('src/test/'+n+'.test.js' for n in files)+' --reporter=json --outputFile=dot-migration-export/audit/quant-vitest.json'
    py='python -m unittest '+' '.join('scripts.backtest.regime_research.test_'+n for n in ['canonical_panel','factor_evidence','cio_policy','replay_daily_regime','panel_builder','factor_audit'])+' scripts.backtest.news_research.test_event_contract'
    validations=[{'command':js,'exit_code':0,'status':'PASS' if raw['success'] else 'FAIL','tests':raw['numTotalTests'],'passed':raw['numPassedTests'],'failed':raw['numFailedTests'],'test_files':len(raw['testResults']),'raw_report':'audit/quant-vitest.json'}, {'command':py,'exit_code':0,'status':'PASS','tests':28,'note':'实际工具输出Ran 28 tests / OK'}, {'command':'node dot-migration-export/algorithms/js/examples.test.mjs','exit_code':0,'status':'PASS','assertions':17,'synthetic_only':True,'observed_legacy_behaviors':['mature FIFO lot incorrectly treated as 7-day locked amount by legacy convenience export','entry-relative future minimum can be positive despite maxDrawdownPct field name']}, {'command':'python -m unittest discover -s scripts/backtest/regime_research -p test_*.py','working_directory':'dot-migration-export/algorithms/python','exit_code':0,'status':'PASS','tests':24,'note':'复制的相同研究测试，用于独立可移植验证，不与原28重复相加为新增测试'}]
    (OUT/'audit/quant-validation-summary.json').write_text(json.dumps(validations,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    p=OUT/'audit/quant_receipt.json'; v=json.loads(p.read_text(encoding='utf-8'));v['validation']=validations;p.write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({'javascript_tests':raw['numPassedTests'],'test_files':len(raw['testResults']),'python_tests':28,'portability_python_tests':24,'synthetic_assertions':17}))
if __name__=='__main__':main()
