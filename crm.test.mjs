import test from 'node:test'
import assert from 'node:assert/strict'
import {pipelineSummary,caseSlaSummary,addDaysIso,slaDaysForSeverity} from './web/crm.js'
import {DatabaseSync} from 'node:sqlite'
import {init} from './ledger.mjs'

test('open value rounds each weighted estimate and win rate uses only closed deals',()=>{
  const p=pipelineSummary([{stage:'qualified',estimatedValue:102,probability:25},
    {stage:'won',estimatedValue:10000,probability:100,quoteEventId:12},{stage:'lost',estimatedValue:200}])
  assert.deepEqual([p.openCount,p.openValue,p.weightedValue,p.winRateBps,p.convertedCount],[1,102,26,5000,1])
})

test('deadline includes the due day and closed cases keep the original resolution date',()=>{
  const slaDueDate=addDaysIso('2024-02-28',slaDaysForSeverity('high'))
  assert.equal(slaDueDate,'2024-03-01')
  const cases=[{slaDueDate,status:'escalated'},{slaDueDate,status:'closed',resolvedAt:'2024-03-01T21:00:00Z'},
    {slaDueDate,status:'resolved',resolvedAt:'2024-03-02T00:00:00Z'}]
  assert.equal(caseSlaSummary(cases,slaDueDate).breachedCount,0)
  assert.deepEqual(caseSlaSummary(cases,'2024-03-02'),{openCount:1,escalatedCount:1,breachedCount:1,resolvedCount:2,onTimeRateBps:5000})
})

test('CRM refuses an unrelated branch at the same schema version',()=>{
  const db=new DatabaseSync(':memory:')
  try {
    init(db)
    db.exec('DROP TABLE crmHistory; PRAGMA user_version=22')
    assert.throws(()=>init(db),/Unrecognized development/)
  } finally {db.close()}
})
