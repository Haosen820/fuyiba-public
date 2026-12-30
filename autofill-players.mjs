#!/usr/bin/env node
// 羽一把 · 球员信息混合自动填充脚本（零依赖，Node >= 18）
//
// 用法：
//   1. 新建一个文本文件（如 new-players.txt），每行一个球员中文名字（# 开头是注释）
//   2. 配置 LLM API（二选一，OpenAI 兼容协议）：
//        方式 A（推荐）：在脚本同目录建 autofill.local.json：
//          {"key":"sk-xxxx","base":"https://api.deepseek.com","model":"deepseek-chat"}
//          该文件只在本机，部署游戏时不要传它
//        方式 B：环境变量 $env:AUTOFILL_LLM_KEY="sk-xxxx"
//        默认走 DeepSeek（国内可直连，无需代理）
//        豆包/方舟:  base 填 https://ark.cn-beijing.volces.com/api/v3，model 填接入点ID
//   3. node autofill-players.mjs new-players.txt
//
// 可选参数：
//   --wikidata     同时尝试 Wikidata 取硬事实（英文名/出生年/协会/持拍手）
//                  国内直连通常超时，会自动跳过；开全局代理/TUN 模式后可用
//   --force        忽略缓存，全部重新请求 LLM（会重新花 token）
//   --out <目录>   输出目录，默认 autofill-output
//   --batch <n>    每次 LLM 请求包含的球员数，默认 15
//   --selftest     跑内置自测（不需要网络/key），验证校验/去重/报告逻辑
//
// 产物（在 --out 目录）：
//   players.import.json  可直接在 admin 后台「导入 JSON」的干净题库片段
//   review-report.md     复核报告：逐人标出 LLM 来源的数字字段（必须人工核实）
//   raw-llm.json         LLM 原始返回缓存（重跑时同名不重复扣费）
//   raw-wikidata.json    Wikidata 原始数据缓存

import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// ==================== 词表（与游戏 index.html 单一事实源保持一致） ====================
const DISCIPLINES=['男单','女单','男双','女双','混双'];
const STATUS=['在役','退役'];
const HANDS=['左','右'];
const ASSOC_VOCAB=['中国','中华台北','中国香港','日本','韩国','马来西亚','印尼','泰国','新加坡',
  '越南','印度','丹麦','法国','西班牙','德国','英格兰','加拿大','美国'];

const ASSOC_REGION={
  '中国':'EastAsia','中华台北':'EastAsia','中国香港':'EastAsia','日本':'EastAsia','韩国':'EastAsia',
  '马来西亚':'SoutheastAsia','印尼':'SoutheastAsia','泰国':'SoutheastAsia','新加坡':'SoutheastAsia',
  '越南':'SoutheastAsia','菲律宾':'SoutheastAsia','缅甸':'SoutheastAsia','柬埔寨':'SoutheastAsia',
  '老挝':'SoutheastAsia','文莱':'SoutheastAsia','东帝汶':'SoutheastAsia',
  '印度':'SouthAsia','斯里兰卡':'SouthAsia','巴基斯坦':'SouthAsia','孟加拉国':'SouthAsia',
  '丹麦':'Europe','法国':'Europe','西班牙':'Europe','德国':'Europe','英格兰':'Europe','英国':'Europe',
  '苏格兰':'Europe','爱尔兰':'Europe','荷兰':'Europe','俄罗斯':'Europe','保加利亚':'Europe',
  '瑞典':'Europe','芬兰':'Europe','波兰':'Europe','瑞士':'Europe','奥地利':'Europe','意大利':'Europe',
  '土耳其':'Europe','乌克兰':'Europe','比利时':'Europe','捷克':'Europe','匈牙利':'Europe',
  '以色列':'Europe','克罗地亚':'Europe','丹麦王国':'Europe',
  '加拿大':'NorthAmerica','美国':'NorthAmerica','墨西哥':'NorthAmerica','危地马拉':'NorthAmerica',
  '巴西':'SouthAmerica','秘鲁':'SouthAmerica',
  '澳大利亚':'Oceania','新西兰':'Oceania',
  '南非':'Africa','埃及':'Africa','尼日利亚':'Africa',
};

// Wikidata/LLM 可能给出的各种中文协会写法 → 游戏词表
const ASSOC_ALIAS={
  '中华人民共和国':'中国','中國':'中国',
  '中華民國':'中华台北','臺灣':'中华台北','台湾':'中华台北','中華臺北':'中华台北','中华民国':'中华台北',
  '中國香港':'中国香港','香港':'中国香港','中华人民共和国香港特别行政区':'中国香港',
  '印度尼西亞':'印尼','印度尼西亚':'印尼','印度尼西亚共和国':'印尼',
  '大韓民國':'韩国','南韩':'韩国',
  '馬來西亞':'马来西亚',
  '泰國':'泰国',
  '丹麥':'丹麦',
  '法國':'法国',
  '德國':'德国',
  '英格蘭':'英格兰','大不列颠及北爱尔兰联合王国':'英格兰','不列颠':'英格兰',
  '美國':'美国','美利坚合众国':'美国',
  '澳洲':'澳大利亚','澳大利亞':'澳大利亚',
};

function normLatin(s){return String(s??'').toLowerCase().replace(/[^a-z]/g,'')}
function deriveRegion(assoc){return ASSOC_REGION[assoc]||'Other'}
function normalizeAssoc(raw){
  if(!raw)return {assoc:'',known:false};
  const t=String(raw).trim();
  if(ASSOC_VOCAB.includes(t))return {assoc:t,known:true};
  if(ASSOC_ALIAS[t])return {assoc:ASSOC_ALIAS[t],known:true};
  // 包含匹配（处理"XX国家队"之类）
  for(const[from,to]of Object.entries(ASSOC_ALIAS))
    if(t.includes(from))return {assoc:to,known:true};
  for(const v of ASSOC_VOCAB)if(t.includes(v))return {assoc:v,known:true};
  return {assoc:t,known:false};
}

// ==================== 校验 ====================
// 从 note 里解析"故为N"的最终金牌数，与 worldTitles 字段比对；
// LLM 常在 note 里正确推理但字段填错，此时以 note 为准并降级置信度
function reconcileTitlesFromNote(r){
  const note=String(r.note||'');
  const m=/故为\s*(\d+)/.exec(note);
  if(!m)return;
  const fromNote=parseInt(m[1],10);
  const field=Number(r.worldTitles);
  if(Number.isInteger(fromNote)&&fromNote>=0&&fromNote<=30&&fromNote!==field){
    r.worldTitles=fromNote;
    r.confidence='low';
    r.note=(note.replace(/\s*$/,'')+`（字段原值${field}，已按note修正为${fromNote}）`).trim();
  }
}

function validateRecord(r){
  const errs=[];
  const needString=v=>typeof v==='string'&&v.trim();
  if(!needString(r.name))errs.push('name 缺失');
  if(!needString(r.nameEn))errs.push('nameEn 缺失');
  if(!needString(r.association))errs.push('association 缺失');
  const by=Number(r.birthYear);
  if(!Number.isInteger(by)||by<1930||by>2012)errs.push(`birthYear 非法(${r.birthYear})`);
  let disc=r.discipline;
  if(!Array.isArray(disc)||!disc.length)errs.push('discipline 缺失');
  else{
    const bad=disc.filter(x=>!DISCIPLINES.includes(x));
    if(bad.length)errs.push(`discipline 含非法值(${bad.join('/')})`);
  }
  const wt=Number(r.worldTitles);
  if(!Number.isInteger(wt)||wt<0||wt>30)errs.push(`worldTitles 非法(${r.worldTitles})`);
  const hr=Number(r.highestRank);
  if(!Number.isInteger(hr)||hr<1||hr>999)errs.push(`highestRank 非法(${r.highestRank})`);
  if(!STATUS.includes(r.status))errs.push(`status 非法(${r.status})`);
  if(!HANDS.includes(r.hand))errs.push(`hand 非法(${r.hand})`);
  return errs;
}

// 组装为游戏标准结构（多余字段不会进导入文件）
function buildPlayer(r,assocNormalized){
  const assoc=assocNormalized.assoc;
  return {
    name:String(r.name).trim(),
    nameEn:String(r.nameEn).trim(),
    association:assoc,
    region:deriveRegion(assoc),
    birthYear:Number(r.birthYear),
    discipline:[...new Set(r.discipline.filter(x=>DISCIPLINES.includes(x)))],
    worldTitles:Number(r.worldTitles),
    highestRank:Number(r.highestRank),
    status:r.status,
    hand:r.hand,
    aliases:[...new Set((r.aliases||[]).map(a=>String(a).trim()).filter(Boolean))],
  };
}

// ==================== LLM ====================
async function llmConfig(root){
  let fileCfg={};
  try{fileCfg=JSON.parse(await readFile(path.join(root,'autofill.local.json'),'utf8'))}catch{}
  const key=process.env.AUTOFILL_LLM_KEY||fileCfg.key||'';
  const base=(process.env.AUTOFILL_LLM_BASE||fileCfg.base||'https://api.deepseek.com').replace(/\/+$/,'');
  const model=process.env.AUTOFILL_LLM_MODEL||fileCfg.model||'deepseek-chat';
  return {key,base,model};
}

function buildMessages(batch,wikidataHints){
  const today=new Date();
  const vocab=`协会仅限：${ASSOC_VOCAB.join('、')}（其他地区可用规范简称）`;
  const lines=batch.map((n,i)=>{
    const h=wikidataHints[n];
    const hint=h&&h.found
      ?`【Wikidata参考，可纠正】英文名=${h.nameEn||'?'}；协会=${h.assocRaw||'?'}；出生=${h.birthYear||'?'}；持拍手=${h.hand||'?'}`
      :'【无Wikidata参考】';
    return `${i+1}. ${n}  ${hint}`;
  }).join('\n');
  const sys=[
    '你是羽毛球数据专家，为一个"根据线索猜羽毛球选手"的游戏整理球员资料。',
    `今天是 ${today.getFullYear()} 年。只输出 JSON，不要输出任何解释。`,
    '字段规则：',
    '- name：中文通用名（与输入一致即可）',
    '- nameEn：赛事球衣上的英文/拼音名，采用带空格规范拼写，如 Shi Yu Qi、Viktor Axelsen',
    '- association：代表协会，'+vocab,
    '- birthYear：出生年份（整数）',
    '- discipline：主攻项目数组，取值仅限 '+DISCIPLINES.join('/'),
    '- worldTitles：世界冠军数 = 奥运会羽毛球个人/双打金牌（1992年起）+ BWF 世锦赛个人/双打金牌；',
    '  不含团体赛（汤姆斯杯/尤伯杯/苏迪曼杯）、世界杯、年终总决赛、世青赛。整数',
    '  ⚠️ 该字段必须与 note 中列出的金牌总数完全一致；先数清楚再填字段',
    '- highestRank：生涯最高 BWF 成年组世界排名（整数，1 为最高）',
    '- status：在役 或 退役（以当前年月为准）',
    '- hand：左 或 右',
    '- aliases：常见中文外号、无空格拼写等，字符串数组，没有就给空数组',
    '- confidence：数字字段（worldTitles/highestRank）把握大用 high，没把握用 low',
    '- note：一句话说明数字依据或不确定点，必须包含"故为N"格式给出最终金牌数；',
    '  完全认不出这个人时所有字段给 null，confidence=low，note 写"未识别"',
    '注意：严禁编造；中华台北/中国香港/中国要区分；双打兼项可给多个 discipline。',
  ].join('\n');
  const user=[
    `请按下面 ${batch.length} 位选手的顺序，输出 JSON 对象：{"players":[...]}，`,
    '数组每项字段：name,nameEn,association,birthYear,discipline,worldTitles,highestRank,status,hand,aliases,confidence,note。',
    '顺序和编号必须与输入一致。',
    '',lines,
  ].join('\n');
  return [{role:'system',content:sys},{role:'user',content:user}];
}

function parseLLMJson(text){
  let t=text.replace(/^[\s\S]*?```(?:json)?/i,'').replace(/```[\s\S]*$/,'').trim();
  const i=t.indexOf('{'),j=t.lastIndexOf('}');
  if(i>=0&&j>i)t=t.slice(i,j+1);
  const obj=JSON.parse(t);
  const arr=Array.isArray(obj)?obj:obj.players;
  if(!Array.isArray(arr))throw new Error('返回中找不到 players 数组');
  return arr;
}

async function callLLM(batch,wikidataHints,cfg){
  const body={
    model:cfg.model,
    messages:buildMessages(batch,wikidataHints),
    temperature:0.1,
    response_format:{type:'json_object'},
  };
  let lastErr;
  for(let attempt=0;attempt<3;attempt++){
    try{
      const ctrl=AbortSignal.timeout(90000);
      const r=await fetch(`${cfg.base}/chat/completions`,{
        method:'POST',
        headers:{'Content-Type':'application/json','Authorization':`Bearer ${cfg.key}`},
        body:JSON.stringify(body),signal:ctrl,
      });
      if(!r.ok){
        const tx=await r.text().catch(()=>'');
        throw new Error(`HTTP ${r.status} ${tx.slice(0,300)}`);
      }
      const j=await r.json();
      const content=j.choices?.[0]?.message?.content;
      if(!content)throw new Error('返回缺少 choices[0].message.content');
      return parseLLMJson(content);
    }catch(e){
      lastErr=e;
      await new Promise(r=>setTimeout(r,800*(attempt+1)));
    }
  }
  throw lastErr;
}

// ==================== Wikidata（可选） ====================
const WD_API='https://www.wikidata.org/w/api.php';
const WD_UA={'User-Agent':'fuyiba-autofill/1.0 (local badminton dataset tool)'};

async function wdSearch(name,timeoutMs=8000){
  const u=`${WD_API}?action=wbsearchentities&search=${encodeURIComponent(name)}&language=zh&format=json&limit=3`;
  const r=await fetch(u,{headers:WD_UA,signal:AbortSignal.timeout(timeoutMs)});
  const j=await r.json();
  return (j.search||[]).map(x=>({id:x.id,label:x.label,desc:x.description||''}));
}

async function wdGetEntities(ids,timeoutMs=10000){
  const out={};
  for(let i=0;i<ids.length;i+=50){
    const chunk=ids.slice(i,i+50);
    const u=`${WD_API}?action=wbgetentities&ids=${chunk.join('|')}&props=labels|claims&languages=zh-cn|zh|en&format=json`;
    const r=await fetch(u,{headers:WD_UA,signal:AbortSignal.timeout(timeoutMs)});
    const j=await r.json();
    Object.assign(out,j.entities||{});
  }
  return out;
}
function claim(ent,prop){return ent?.claims?.[prop]?.[0]?.mainsnak?.datavalue?.value}
function claimId(ent,prop){const v=claim(ent,prop);return v?.id||''}
function claimYear(ent,prop){
  const v=claim(ent,prop);
  if(!v?.time)return null;
  const m=/(-?\d{4})/.exec(v.time);
  return m?parseInt(m[1],10):null;
}

async function fetchWikidata(names,onProgress){
  const result={};
  // 1) 搜索候选
  const candidates={};
  for(const n of names){
    try{
      const hits=await wdSearch(n);
      candidates[n]=hits;
      if(!hits.length)result[n]={found:false,reason:'搜索无结果'};
    }catch(e){
      if(e?.name==='TimeoutError'||/timeout/i.test(e.message))
        throw new Error('WIKIDATA_UNREACHABLE');
      result[n]={found:false,reason:`搜索失败:${e.message}`};
    }
    onProgress?.(`Wikidata 搜索 ${names.indexOf(n)+1}/${names.length}`);
    await new Promise(r=>setTimeout(r,120));
  }
  // 2) 批量取实体
  const allIds=[...new Set(Object.values(candidates).flat().map(x=>x.id))];
  if(!allIds.length)return result;
  const ents=await wdGetEntities(allIds);
  // 附带把协会/手性/运动等 value 实体的标签也取回来
  const refIds=new Set();
  for(const e of Object.values(ents)){
    for(const p of ['P1532','P27','P741','P641','P106']){
      const id=claimId(e,p);if(id)refIds.add(id);
    }
  }
  const refEnts=await wdGetEntities([...refIds]);
  const labelOf=id=>{
    const e=refEnts[id]||ents[id];
    return e?.labels?.['zh-cn']?.value||e?.labels?.zh?.value||e?.labels?.en?.value||'';
  };
  const isBadminton=id=>/badminton|羽毛球/i.test(labelOf(id));

  for(const[n,hits]of Object.entries(candidates)){
    if(!hits?.length)continue;
    let best=null,bestScore=-1;
    for(const h of hits){
      const e=ents[h.id];if(!e)continue;
      let score=0;
      if(/badminton|羽毛球/i.test(h.desc))score+=5;
      if(isBadminton(claimId(e,'P641')))score+=10;
      const occ=e.claims?.P106||[];
      if(occ.some(c=>isBadminton(c.mainsnak?.datavalue?.value?.id)))score+=8;
      if(claimId(e,'P569'))score+=1;
      if(score>bestScore){bestScore=score;best=e}
    }
    if(!best||bestScore<=0){result[n]={found:false,reason:'候选均非羽毛球运动员',candidates:hits};continue}
    const countryId=claimId(best,'P1532')||claimId(best,'P27');
    const handId=claimId(best,'P741');
    const handRaw=labelOf(handId);
    let hand='';
    if(/right|右/i.test(handRaw))hand='右';
    else if(/left|左/i.test(handRaw))hand='左';
    result[n]={
      found:true,
      wdId:best.title,
      nameEn:best.labels?.en?.value||'',
      nameZh:best.labels?.zh?.value||best.labels?.['zh-cn']?.value||'',
      assocRaw:labelOf(countryId),
      birthYear:claimYear(best,'P569'),
      hand,
    };
  }
  return result;
}

// ==================== 主流程 ====================
function parseArgs(argv){
  const a={namesFile:null,wikidata:false,force:false,out:'autofill-output',batch:15,selftest:false};
  for(let i=2;i<argv.length;i++){
    const x=argv[i];
    if(x==='--wikidata')a.wikidata=true;
    else if(x==='--force')a.force=true;
    else if(x==='--selftest')a.selftest=true;
    else if(x==='--out')a.out=argv[++i];
    else if(x==='--batch')a.batch=parseInt(argv[++i],10)||15;
    else if(!x.startsWith('--'))a.namesFile=x;
  }
  return a;
}
async function readJsonIfExists(f,fallback){
  try{return JSON.parse(await readFile(f,'utf8'))}catch{return fallback}
}
async function loadNameList(file){
  const txt=await readFile(file,'utf8');
  return [...new Set(
    txt.split(/\r?\n/).map(l=>l.trim()).filter(l=>l&&!l.startsWith('#'))
  )];
}

async function main(){
  const args=parseArgs(process.argv);
  if(args.selftest){await selftest();return}
  if(!args.namesFile){
    console.error('用法: node autofill-players.mjs <名字清单.txt> [--wikidata] [--force] [--out 目录] [--batch n]');
    process.exit(1);
  }
  const root=path.dirname(fileURLToPath(import.meta.url));
  const names=await loadNameList(path.resolve(args.namesFile));
  if(!names.length){console.error('名字清单为空');process.exit(1)}
  await mkdir(args.out,{recursive:true});

  const existing=JSON.parse(await readFile(path.join(root,'players.json'),'utf8'));
  const rawLlmPath=path.join(args.out,'raw-llm.json');
  const rawWdPath=path.join(args.out,'raw-wikidata.json');
  const rawLlm=args.force?{}:await readJsonIfExists(rawLlmPath,{});
  let rawWd=args.force?{}:await readJsonIfExists(rawWdPath,{});

  console.log(`名单 ${names.length} 人；现有题库 ${existing.length} 人`);

  // —— Wikidata（可选）——
  let wdHints={};
  if(args.wikidata){
    const missing=names.filter(n=>!rawWd[n]);
    if(missing.length){
      process.stdout.write('尝试 Wikidata（国内直连可能超时）…\n');
      try{
        wdHints=await fetchWikidata(missing,(m)=>process.stdout.write(`\r${m}   `));
        process.stdout.write('\n');
        Object.assign(rawWd,wdHints);
        await writeFile(rawWdPath,JSON.stringify(rawWd,null,2));
        const ok=names.filter(n=>rawWd[n]?.found).length;
        console.log(`Wikidata 命中 ${ok}/${names.length}`);
      }catch(e){
        if(e.message==='WIKIDATA_UNREACHABLE'){
          console.log('\nWikidata 不可达（国内网络常见），已跳过。开全局代理后可加 --wikidata 重跑。');
        }else throw e;
      }
    }
  }
  for(const n of names)if(rawWd[n])wdHints[n]=rawWd[n];
  // 把协会原文规范化后传给提示词
  for(const[n,h]of Object.entries(wdHints)){
    if(h.found&&h.assocRaw)h.association=normalizeAssoc(h.assocRaw).assoc;
  }

  // —— LLM ——
  const cfg=await llmConfig(root);
  if(!cfg.key){
    console.error([
      '未配置 LLM API key，二选一：',
      '  A. 在脚本同目录创建 autofill.local.json：{"key":"sk-xxxx"}',
      '  B. PowerShell: $env:AUTOFILL_LLM_KEY="sk-xxxx"',
      'DeepSeek key 获取：https://platform.deepseek.com（国内直连）',
      '豆包/方舟用户还要设置 base=https://ark.cn-beijing.volces.com/api/v3 和 model=接入点ID。',
    ].join('\n'));
    process.exit(1);
  }
  console.log(`LLM: ${cfg.base} / ${cfg.model}`);
  const todo=names.filter(n=>args.force||!rawLlm[n]);
  for(let i=0;i<todo.length;i+=args.batch){
    const batch=todo.slice(i,i+args.batch);
    process.stdout.write(`\rLLM 批次 ${Math.floor(i/args.batch)+1}/${Math.ceil(todo.length/args.batch)}（${batch[0]} 等 ${batch.length} 人）   `);
    const arr=await callLLM(batch,wdHints,cfg);
    if(arr.length!==batch.length)
      console.log(`\n警告：本批返回 ${arr.length} 条（请求 ${batch.length} 人），将按顺序尽量对齐`);
    batch.forEach((n,idx)=>{rawLlm[n]=arr[idx]??{name:n,note:'本批缺失',_missing:true}});
    await writeFile(rawLlmPath,JSON.stringify(rawLlm,null,2));
    await new Promise(r=>setTimeout(r,300));
  }
  process.stdout.write('\n');

  // —— 汇总、校验、去重 ——
  const {accepted,dupes,unrecognized,rejected}=summarize(names,rawLlm,wdHints,existing);

  // admin 后台「导入 JSON」会覆盖整个本地题库，因此导入文件必须是
  // 「现有题库 + 新增」的合并结果，避免导入时丢失已有数据
  const newPlayers=accepted.map(x=>x.player);
  const merged=[...existing,...newPlayers];
  const importFile=path.join(args.out,'players.import.json');
  await writeFile(importFile,JSON.stringify(merged,null,2));
  // 同时输出仅含新增球员的片段，方便人工核对
  await writeFile(path.join(args.out,'players.new-only.json'),JSON.stringify(newPlayers,null,2));
  const report=buildReport({accepted,dupes,unrecognized,rejected,usedWd:args.wikidata,existingCount:existing.length});
  await writeFile(path.join(args.out,'review-report.md'),report);

  console.log([
    `完成：新增 ${accepted.length} 人 → 合并导入文件（${merged.length} 人）已生成：${importFile}`,
    `仅新增球员片段 → players.new-only.json（便于核对）`,
    `重复跳过 ${dupes.length}；未识别 ${unrecognized.length}；校验失败 ${rejected.length}`,
    `复核报告 → ${path.join(args.out,'review-report.md')}（数字字段务必人工核实后再导入）`,
  ].join('\n'));
}

function summarize(names,rawLlm,wdHints,existing){
  const accepted=[],dupes=[],unrecognized=[],rejected=[];
  const existName=new Set(existing.map(p=>p.name));
  const existLatin=new Set(existing.flatMap(p=>[normLatin(p.nameEn),...(p.aliases||[]).map(normLatin)]).filter(Boolean));

  for(const n of names){
    const r=rawLlm[n]||{};
    const wd=wdHints[n];
    // LLM 字段缺失时用 Wikidata 硬事实兜底
    if(wd?.found){
      r.nameEn=r.nameEn||wd.nameEn||n;
      if(!r.birthYear&&wd.birthYear)r.birthYear=wd.birthYear;
      if(!r.hand&&wd.hand)r.hand=wd.hand;
      if((!r.association)&&wd.assocRaw){
        const nz=normalizeAssoc(wd.assocRaw);if(nz.assoc)r.association=nz.assoc;
      }
    }
    r.name=r.name||n;

    const isUnrecognized=r._missing||/未识别|认不出|无法确定|don'?t know/i.test(r.note||'')||
      (!r.nameEn&&!r.birthYear&&!r.highestRank);
    if(isUnrecognized){unrecognized.push({name:n,note:r.note||'LLM 未能识别'});continue}

    // LLM 字段值与 note 推理不一致时，以 note 为准并降级
    reconcileTitlesFromNote(r);

    const an=normalizeAssoc(r.association);
    r.association=an.assoc;
    const errs=validateRecord(r);
    if(errs.length){rejected.push({name:n,errs,raw:r});continue}

    const player=buildPlayer(r,an);
    if(existName.has(player.name)||existLatin.has(normLatin(player.nameEn))){
      dupes.push({name:n,matched:player.name});continue}
    const dupAlias=player.aliases.find(a=>existLatin.has(normLatin(a)));
    if(dupAlias){dupes.push({name:n,matched:dupAlias});continue}

    accepted.push({
      player,
      confidence:r.confidence==='high'?'high':'low',
      note:r.note||'',
      wdFound:!!wd?.found,
      assocKnown:an.known,
      sources:{
        nameEn:wd?.found&&!rawLlm[n]?.nameEn?'wikidata':'llm',
        birthYear:wd?.found&&rawLlm[n]?.birthYear==null?'wikidata':'llm',
      },
    });
  }
  return {accepted,dupes,unrecognized,rejected};
}

function esc(s){return String(s??'').replace(/\|/g,'\\|').replace(/\n/g,' ')}
function buildReport({accepted,dupes,unrecognized,rejected,usedWd,existingCount}){
  const now=new Date().toLocaleString('zh-CN');
  const warn=p=>p.confidence!=='high'?'⚠️':'';
  let md=`# 球员自动填充复核报告\n\n生成时间：${now}\n\n`;
  md+=`## ✅ 可导入（${accepted.length} 人）\n\n`;
  md+='> ⚠️ = LLM 对数字字段（🏆冠军数/最高排名）把握不大，**必须人工核实**。即使没有 ⚠️，数字也建议抽查。\n\n';
  md+='| # | 选手 | 英文名 | 协会 | 出生 | 项目 | 🏆 | 排名 | 状态 | 手 | 别名 | 备注 |\n';
  md+='|---|---|---|---|---|---|---|---|---|---|---|---|\n';
  accepted.forEach((x,i)=>{
    const p=x.player;
    md+=`|${i+1}|${warn(x)} ${esc(p.name)}|${esc(p.nameEn)}|${esc(p.association)}${x.assocKnown?'':'（陌生词）'}|${p.birthYear}|${p.discipline.join('/')}|${p.worldTitles}|${p.highestRank}|${p.status}|${p.hand}|${esc(p.aliases.join(', '))}|${esc(x.note)}|\n`;
  });
  md+=`\n**导入方法**（安全）：admin.html → 导入 JSON → 选择 \`players.import.json\`。\n`;
  md+=`该文件 = 现有题库（${existingCount||'?'} 人）+ 本次新增（${accepted.length} 人），直接导入不会丢失已有数据。\n`;
  md+=`仅新增球员的片段见 \`players.new-only.json\`，可用于人工核对。\n`;
  md+=`> 若你在 admin 后台手动添加过球员（仅存于本机 localStorage），请先在后台「导出」备份，`;
  md+=`因为导入会覆盖 localStorage 里的本地题库。\n`;
  if(dupes.length){
    md+=`\n## 🔁 与现有题库重复（${dupes.length} 人，已跳过）\n\n`;
    md+=dupes.map(d=>`- ${esc(d.name)} → 匹配「${esc(d.matched)}」`).join('\n')+'\n';
  }
  if(unrecognized.length){
    md+=`\n## ❓ 未能识别（${unrecognized.length} 人）\n\n`;
    md+=unrecognized.map(d=>`- ${esc(d.name)}（${esc(d.note)}）`).join('\n')+'\n';
  }
  if(rejected.length){
    md+=`\n## ⛔ 校验失败（${rejected.length} 人，未进导入文件）\n\n`;
    md+=rejected.map(d=>`- ${esc(d.name)}：${d.errs.join('；')}`).join('\n')+'\n';
  }
  md+=`\n---\n数据源：LLM${usedWd?' + Wikidata（硬事实）':'（本次未启用 Wikidata）'}。🏆=奥运+世锦赛个人/双打金牌，不含团体赛。\n`;
  return md;
}

// ==================== 自测 ====================
async function selftest(){
  let pass=0;
  const ok=(c,m)=>{if(!c)throw new Error('自测失败: '+m);pass++};
  ok(normalizeAssoc('印度尼西亚').assoc==='印尼','印尼规范化');
  ok(normalizeAssoc('中華民國').assoc==='中华台北','中华台北规范化');
  ok(normalizeAssoc('中國香港').assoc==='中国香港','中国香港规范化');
  ok(normalizeAssoc('火星羽协').assoc==='火星羽协'&&!normalizeAssoc('火星羽协').known,'陌生协会透传');
  ok(deriveRegion('日本')==='EastAsia','区域派生');
  ok(deriveRegion('火星羽协')==='Other','未知区域 Other');
  ok(normLatin('Shi Yu Qi')==='shiyuqi','拉丁归一化');

  const good={name:'测试员',nameEn:'Test Player',association:'丹麦',birthYear:1994,
    discipline:['男单'],worldTitles:2,highestRank:1,status:'在役',hand:'右',aliases:['Tester']};
  ok(validateRecord(good).length===0,'完整记录通过校验');
  ok(validateRecord({...good,birthYear:1820}).length===1,'出生年范围');
  ok(validateRecord({...good,discipline:['足球']}).length===1,'项目枚举');
  ok(validateRecord({...good,worldTitles:-1}).length===1,'冠军数非负');
  ok(validateRecord({...good,highestRank:0}).length===1,'排名>=1');
  const p=buildPlayer({...good,discipline:['男单','男单'],aliases:['a','a','']},normalizeAssoc('丹麦'));
  ok(p.region==='Europe'&&p.discipline.length===1&&p.aliases.length===1,'buildPlayer 去重+区域');

  // 对账：note 里的"故为N"与字段不一致时以 note 为准并降级
  const r1={name:'x',nameEn:'y',association:'中国',birthYear:1990,discipline:['男单'],
    worldTitles:4,highestRank:1,status:'在役',hand:'右',aliases:[],confidence:'high',
    note:'2010世锦赛+2012奥运，故为2'};
  reconcileTitlesFromNote(r1);
  ok(r1.worldTitles===2&&r1.confidence==='low'&&r1.note.includes('已按note修正为2'),'对账修正并降级');
  const r2={...r1,worldTitles:2,confidence:'high',note:'故为2'};
  reconcileTitlesFromNote(r2);
  ok(r2.worldTitles===2&&r2.confidence==='high','一致时不降级');
  const r3={...r1,worldTitles:4,note:'没有数字'};
  reconcileTitlesFromNote(r3);
  ok(r3.worldTitles===4,'无 故为N 时不修改');

  // LLM JSON 解析容错（代码块包裹、前后有废话）
  const arr=parseLLMJson('好的，结果如下：\n```json\n{"players":[{"name":"a"}]}\n```\n谢谢');
  ok(arr.length===1&&arr[0].name==='a','LLM JSON 容错解析');

  // 汇总：去重 / 未识别 / 校验失败
  const existing=[{name:'石宇奇',nameEn:'Shi Yu Qi',aliases:['石头']}];
  const names=['石宇奇','新人甲','坏数据','陌生人'];
  const raw={
    '石宇奇':{...good,name:'石宇奇',nameEn:'SHI YUQI'},                                    // 重复
    '新人甲':{...good,name:'新人甲',nameEn:'New Guy',confidence:'low',note:'排名存疑'},     // 接受但待复核
    '坏数据':{...good,name:'坏数据',birthYear:1700},                                        // 校验失败
    '陌生人':{name:'陌生人',note:'未识别'},                                                 // 未识别
  };
  const s=summarize(names,raw,{},existing);
  ok(s.dupes.length===1&&s.dupes[0].name==='石宇奇','去重生效');
  ok(s.accepted.length===1&&s.accepted[0].player.name==='新人甲','接受 1 人');
  ok(s.accepted[0].confidence==='low','低置信度标记');
  ok(s.rejected.length===1,'拒绝 1 人');
  ok(s.unrecognized.length===1,'未识别 1 人');
  const imp=s.accepted[0].player;
  ok(JSON.stringify(Object.keys(imp))===JSON.stringify(['name','nameEn','association','region','birthYear','discipline','worldTitles','highestRank','status','hand','aliases']),'导入字段顺序干净');

  const report=buildReport({...s,existingCount:1});
  ok(report.includes('可导入（1 人）')&&report.includes('待复核')===false,'报告生成');

  console.log(`selftest 通过：${pass} 项断言全部 OK`);
}

main().catch(e=>{console.error('\n运行失败:',e.message);process.exit(1)});
