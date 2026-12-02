import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import ts from 'typescript-legacy';

test('UI migration reuses existing translation bindings and adds only missing runtime imports',async()=>{
 const{applyUiTranslations}=await import('../scripts/i18n/migrate.mjs');
 for(const imported of ['useTranslation as useUiTranslation','i18n as uiI18n','i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue']){
  const source=`import {${imported}} from "@/i18n";export function Demo(){return <p>待处理</p>}`;
  const result=applyUiTranslations(source,'Demo.tsx',{'待处理':{key:'pending'}},'common');
  const ast=ts.createSourceFile('Demo.tsx',result.code,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX),bindings=[];
  for(const statement of ast.statements)if(ts.isImportDeclaration(statement)&&statement.importClause?.namedBindings&&ts.isNamedImports(statement.importClause.namedBindings))for(const specifier of statement.importClause.namedBindings.elements)bindings.push(specifier.name.text);
  for(const name of ['uiI18n','useUiTranslation','uiTextValue'])assert.equal(bindings.filter(value=>value===name).length,1,name+' must have one runtime binding.');
 }
});

test('UI collection excludes stored values, prose inputs, and option text used as a value',async()=>{
  const {collectUiMessages}=await import('../scripts/i18n/migrate.mjs');
  const source=`export function Demo(){const prompt="保持中文创作";return <div><input placeholder="请输入有效的访问令牌。" defaultValue="保留正文"/><textarea>保留正文</textarea><select><option value="原有值">选项名称</option><option>隐式原有值</option></select><span>{status === "完成" ? "可阅读" : "等待生成"}</span></div>}`;
  const messages=collectUiMessages(source,'Demo.tsx');
  const texts=messages.map(message=>message.text);
  assert.deepEqual(texts.sort(),['请输入有效的访问令牌。','选项名称','可阅读','等待生成'].sort());
  assert.ok(messages.every(message=>message.context && message.start>=0));
});

test('adjacent display text and expressions are one message with stable named parameters',async()=>{
  const {collectUiMessages}=await import('../scripts/i18n/migrate.mjs');
  const messages=collectUiMessages('export function Demo(){return <p>已保存 {written} 章正文，全书目标 {target} 章。</p>}','Demo.tsx');
  assert.equal(messages.length,1);
  assert.equal(messages[0].text,'已保存 {{written}} 章正文，全书目标 {{target}} 章。');
  assert.deepEqual(messages[0].params,[{name:'written',expression:'written'},{name:'target',expression:'target'}]);
});

test('migrated components render English while the saved payload stays Chinese',async()=>{
  const {applyUiTranslations}=await import('../scripts/i18n/migrate.mjs');
  const source=`export const saved={content:"保留中文内容",genre:"原有题材"};export function SavedPayload(){return saved;}export function Demo(){return <div><input readOnly value={saved.content} placeholder="请输入有效的访问令牌。"/><span>{" 请输入有效的访问令牌。 "}</span></div>}`;
  const {code,changes}=applyUiTranslations(source,'Demo.tsx',{'请输入有效的访问令牌。':{key:'tokenRequired'}},'errors');
  assert.equal(changes,2);
  const root=fileURLToPath(new URL('..',import.meta.url));
  const output=path.join(root,'tests',`.i18n-migration-${process.pid}-${Date.now()}.mjs`);
  const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
  try {
    await build({stdin:{resolveDir:root,loader:'tsx',contents:code+`\nimport React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {setLocale} from './src/i18n';export async function render(){await setLocale('en');return renderToStaticMarkup(<Demo/>);}`},bundle:true,platform:'node',format:'esm',packages:'external',jsx:'automatic',alias:{'@':path.join(root,'src')},outfile:output,logLevel:'silent'});
    const result=await import(pathToFileURL(output).href);
    assert.equal(result.saved.content,'保留中文内容');
    assert.equal(result.saved.genre,'原有题材');
    assert.equal(result.SavedPayload().content,'保留中文内容');
    assert.match(await result.render(),/placeholder="Enter a valid access token\."/);
    assert.match(await result.render(),/value="保留中文内容"/);
    assert.match(await result.render(),/<span> Enter a valid access token\. <\/span>/);
  }finally{if(fs.existsSync(output))fs.unlinkSync(output);}
});

test('UI migration is idempotent and refuses keys or placeholders outside its catalog contract',async()=>{
  const {applyUiTranslations}=await import('../scripts/i18n/migrate.mjs');
  const source='export function Demo(){return <p>提示内容</p>}';
  const catalog={'提示内容':{key:'tokenRequired'}};
  const first=applyUiTranslations(source,'Demo.tsx',catalog,'errors');
  assert.equal(applyUiTranslations(first.code,'Demo.tsx',catalog,'errors').code,first.code);
  assert.throws(()=>applyUiTranslations(source,'Demo.tsx',{'提示内容':{key:'invalid key'}},'errors'),/key/i);
});

test('arrow components containing memoized JSX remain valid programs after migration',async()=>{
  const {applyUiTranslations}=await import('../scripts/i18n/migrate.mjs');
  const source='export const Demo=()=> <section>{useMemo(()=> <p>提示内容</p>,[])}</section>';
  const {code}=applyUiTranslations(source,'Demo.tsx',{'提示内容':{key:'tokenRequired'}},'errors');
  const parsed=ts.createSourceFile('Demo.tsx',code,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  assert.equal(parsed.parseDiagnostics.length,0);
});

test('migration invalidates translated display memos without changing business memo dependencies',async()=>{
  const {applyUiTranslations}=await import('../scripts/i18n/migrate.mjs');
  const source='export function Demo({id}){const request=useMemo(()=>({id}),[id]);const display=useMemo(()=> <p>提示内容</p>,[id]);useEffect(()=>saveDraft(request),[request]);return <section>{display}</section>}';
  const {code}=applyUiTranslations(source,'Demo.tsx',{'提示内容':{key:'notice'}},'errors');
  assert.match(code,/request=useMemo\(\(\)=>\(\{id\}\),\[id\]\)/);
  assert.match(code,/display=useMemo\([\s\S]*?\[id, uiI18n\.resolvedLanguage\]\)/);
  assert.match(code,/useEffect\(\(\)=>saveDraft\(request\),\[request\]\)/);
  const trailing=applyUiTranslations('export function Demo({id}){const display=useMemo(()=> <p>提示内容</p>,[id,]);return display;}','Demo.tsx',{'提示内容':{key:'notice'}},'errors').code;
  const parsed=ts.createSourceFile('Demo.tsx',trailing,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let memoDependencies;
  function visit(node){if(ts.isCallExpression(node)&&node.expression.getText(parsed)==='useMemo')memoDependencies=node.arguments[1];ts.forEachChild(node,visit);}visit(parsed);
  assert.equal(memoDependencies.elements.length,2);assert.ok(memoDependencies.elements.every(element=>!ts.isOmittedExpression(element)));
});

test('rich sentence migration passes the numeric plural selector and validates its placeholder',async()=>{
  const {applyUiTranslations}=await import('../scripts/i18n/migrate.mjs');
  const source='export function Demo({items}){return <p>{items.length} 章</p>}';
  const {code}=applyUiTranslations(source,'Demo.tsx',{'{{length}} 章':{key:'chapters',countParam:'length'}},'home');
  assert.match(code,/<UiText[^>]*count=\{\(?items\.length\)?\}/);
  assert.throws(()=>applyUiTranslations(source,'Demo.tsx',{'{{length}} 章':{key:'chapters',countParam:'unknown'}},'home'),/count placeholder/i);
});

test('language switching is absent from cover draft, conversation request and model adapter memo inputs',()=>{
  const clientDir=fileURLToPath(new URL('..',import.meta.url));
  for(const [file,name]of [
    ['src/pages/novels/components/cover/NovelCoverDialog.tsx','draftInput'],
    ['src/components/characterConversation/CharacterConversationWorkbench.tsx','request'],
    ['src/pages/chat/components/AssistantChatPanel.tsx','chatModel'],
  ]){
    const source=fs.readFileSync(path.join(clientDir,file),'utf8');const ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let dependencies;
    function visit(node){if(ts.isVariableDeclaration(node)&&node.name.getText(ast)===name&&node.initializer&&ts.isCallExpression(node.initializer))dependencies=node.initializer.arguments[1]?.getText(ast);ts.forEachChild(node,visit);}visit(ast);
    assert.ok(dependencies,`${file}: memo found`);assert.doesNotMatch(dependencies,/resolvedLanguage/,`${file}: language cannot reset business state`);
  }
});

test('mixed labels and conditional display values form a sentence without changing the guard',async()=>{
  const {collectUiMessages,applyUiTranslations}=await import('../scripts/i18n/migrate.mjs');
  const source='export function Demo(){return <p>状态：{status === "完成" ? "可阅读" : "等待生成"}</p>}';
  const messages=collectUiMessages(source,'Demo.tsx');
  assert.ok(messages.some(message=>message.text==='状态：{{value1}}'));
  assert.ok(!messages.some(message=>message.text==='完成'));
  const catalog={'状态：{{value1}}':{key:'displayStatus'},'可阅读':{key:'readable'},'等待生成':{key:'waiting'}};
  const {code,changes}=applyUiTranslations(source,'Demo.tsx',catalog,'errors');
  const parsed=ts.createSourceFile('Demo.tsx',code,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  assert.equal(parsed.parseDiagnostics.length,0);
  const literals=[];function walk(node){if(ts.isStringLiteral(node))literals.push(node.text);ts.forEachChild(node,walk);}walk(parsed);
  assert.ok(literals.includes('完成'));
  assert.ok(literals.includes('readable'));
  assert.ok(literals.includes('waiting'));
  assert.equal(changes,1);
});

test('display placeholders cannot override i18next language, namespace, or count options',async()=>{
  const {collectUiMessages}=await import('../scripts/i18n/migrate.mjs');
  const [message]=collectUiMessages('export function Demo(){return <p>项目：{item.ns}，数量：{item.count}，上下文：{item.context}</p>}','Demo.tsx');
  assert.deepEqual(message.params.map(param=>param.name),['valueNs','valueCount','valueContext']);
});

test('UI extraction leaves filter guards and serialized data unchanged',async()=>{
  const {collectUiMessages}=await import('../scripts/i18n/migrate.mjs');
  const source='export function Demo(){return <><span>{items.some(item=>item.name.includes("原始名称"))?"已选择":"未选择"}</span><pre>{JSON.stringify({title:"原始内容"})}</pre><div>{JSON.stringify({title:"原始数据"})}</div></>}';
  assert.deepEqual(collectUiMessages(source,'Demo.tsx').map(message=>message.text).sort(),['已选择','未选择'].sort());
});

test('render callbacks expose their display text without translating computed data',async()=>{
  const {collectUiMessages}=await import('../scripts/i18n/migrate.mjs');
  const source='export const renderPreview=(item)=><div title="版本对比"><span>本次将写回</span><span>{item.id === "原始标识" ? "可采纳" : "等待候选"}</span><pre>{item.content}</pre></div>;';
  assert.deepEqual(collectUiMessages(source,'Preview.tsx').map(message=>message.text).sort(),['版本对比','本次将写回','可采纳','等待候选'].sort());
});

test('handbook field guidance is display text while unrelated hint data stays unchanged',async()=>{
 const {collectUiMessages}=await import('../scripts/i18n/migrate.mjs');
 const source='export function Demo(){return <><HandbookField hint="规则说明" title="规则名称"/><Task hint="保持原始输入"/></>}';
 assert.deepEqual(collectUiMessages(source,'Demo.tsx').map(message=>message.text).sort(),['规则说明','规则名称'].sort());
});

test('language renders cannot clear cached manual edit analysis through an unstable mutation object',()=>{
 const clientDir=fileURLToPath(new URL('..',import.meta.url));
 const file='src/pages/tasks/components/TaskCenterManualEditImpactCard.tsx';
 const source=fs.readFileSync(path.join(clientDir,file),'utf8');const ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let dependencies;
 const visit=node=>{if(ts.isCallExpression(node)&&node.expression.getText(ast)==='useEffect'&&node.arguments[0]?.getText(ast).includes('mutation.reset()'))dependencies=node.arguments[1]?.elements.map(item=>item.getText(ast));ts.forEachChild(node,visit);};visit(ast);
 assert.deepEqual(dependencies,['mutation.reset','task.id']);
});
