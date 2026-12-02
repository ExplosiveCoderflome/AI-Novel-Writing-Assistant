import ts from 'typescript-legacy';
import {collectUiMessages,componentName,parseSource} from './collect.mjs';
export {collectUiMessages} from './collect.mjs';

function applyEdits(source,edits) {
  for(const edit of edits.sort((a,b)=>b.start-a.start))source=source.slice(0,edit.start)+edit.text+source.slice(edit.end);
  return source;
}

function containsJsx(node) {
  if(ts.isJsxElement(node)||ts.isJsxSelfClosingElement(node)||ts.isJsxFragment(node))return true;
  return ts.forEachChild(node,containsJsx)===true;
}

/** Applies only an explicit reviewed catalog; this tool never translates saved content. */
export function applyUiTranslations(source,fileName,catalog,namespace) {
  if(!/^[a-z][A-Za-z0-9_-]*$/.test(namespace))throw new Error('Invalid namespace');
  const messages=collectUiMessages(source,fileName);
  const edits=[];
  const mapped=messages.filter(message=>Object.hasOwn(catalog,message.text));
  const sourceAst=parseSource(source,fileName);
  const translatedMemos=[];
  function inspectMemo(node){
    if(ts.isCallExpression(node)&&node.expression.getText(sourceAst)==='useMemo'&&node.arguments.length===2&&ts.isArrayLiteralExpression(node.arguments[1])){
      const callback=node.arguments[0];
      translatedMemos.push(mapped.some(message=>message.start>=callback.getStart(sourceAst)&&message.end<=callback.end));
    }
    ts.forEachChild(node,inspectMemo);
  }
  ts.forEachChild(sourceAst,inspectMemo);
  const contains=(outer,inner)=>outer.start<=inner.start&&outer.end>=inner.end&&(outer.start<inner.start||outer.end>inner.end);
  function renderMessage(message){
    const entry=catalog[message.text];
    if(!/^[a-z][A-Za-z0-9_]*$/.test(entry.key))throw new Error(`Invalid translation key for ${message.text}`);
    const expressions=new Map(message.params.map(param=>{
      const range=message.expressions?.find(range=>range.name===param.name);
      if(!range)return [param.name,param.expression];
      const nested=mapped.filter(child=>contains(message,child)&&child.start>=range.start&&child.end<=range.end);
      const top=nested.filter(child=>!nested.some(parent=>contains(parent,child)));
      return [param.name,applyEdits(param.expression,top.map(child=>({start:child.start-range.start,end:child.end-range.start,text:renderMessage(child)})))];
    }));
    if(entry.countParam&&!message.params.some(param=>param.name===entry.countParam))throw new Error('Unknown count placeholder');
    if(message.kind==='group'&&message.params.length){
      const values=message.params.map(param=>`${param.name}: (${expressions.get(param.name)})`);
      const count=entry.countParam?` count={(${expressions.get(entry.countParam)})}`:'';
      return (message.prefix?'{'+JSON.stringify(message.prefix)+'}':'')+`<UiText namespace=${JSON.stringify(namespace)} messageKey=${JSON.stringify(entry.key)}${count}${values.length?' values={{'+values.join(', ')+'}}':''} />`+(message.suffix?'{'+JSON.stringify(message.suffix)+'}':'');
    }
    const params=message.params.map(param=>`${param.name}: uiTextValue((${expressions.get(param.name)})${message.kind==='literal'?', "template"':''})`);
    if(entry.countParam&&!message.params.some(param=>param.name==='count'))params.push(`count: (${expressions.get(entry.countParam)})`);
    let replacement=`uiI18n.t(${JSON.stringify(entry.key)}, {ns: ${JSON.stringify(namespace)}${params.length?', '+params.join(', '):''}})`;
    if(message.prefix||message.suffix)replacement='('+[message.prefix?JSON.stringify(message.prefix):'',replacement,message.suffix?JSON.stringify(message.suffix):''].filter(Boolean).join(' + ')+')';
    if(message.kind!=='literal')replacement='{'+replacement+'}';
    return replacement;
  }
  for(const message of mapped){
    if(mapped.some(parent=>contains(parent,message)))continue;
    edits.push({start:message.start,end:message.end,text:renderMessage(message)});
  }
  if(!edits.length)return {code:source,changes:0};
  let code=applyEdits(source,edits);
  let ast=parseSource(code,fileName);
  const memoEdits=[];
  let memoIndex=0;
  function visitMemo(node){
    if(ts.isCallExpression(node)&&node.expression.getText(ast)==='useMemo'&&node.arguments.length===2&&ts.isArrayLiteralExpression(node.arguments[1])){
      const dependencies=node.arguments[1];
      const needsLanguage=translatedMemos[memoIndex++];
      if(needsLanguage&&!dependencies.elements.some(element=>element.getText(ast)==='uiI18n.resolvedLanguage'))memoEdits.push({start:dependencies.end-1,end:dependencies.end-1,text:`${dependencies.elements.length?(dependencies.elements.hasTrailingComma?' ':', '):''}uiI18n.resolvedLanguage`});
    }
    ts.forEachChild(node,visitMemo);
  }
  ts.forEachChild(ast,visitMemo);
  code=applyEdits(code,memoEdits);
  ast=parseSource(code,fileName);
  const hooks=[];
  function visit(node){
    if(componentName(node)&&containsJsx(node.body)){
      const body=node.body;
      if(ts.isBlock(body)){
        const exists=body.statements.some(statement=>ts.isExpressionStatement(statement)&&ts.isCallExpression(statement.expression)&&statement.expression.expression.getText(ast)==='useUiTranslation'&&statement.expression.arguments[0]?.getText(ast)===JSON.stringify(namespace));
        if(!exists)hooks.push({start:body.getStart(ast)+1,end:body.getStart(ast)+1,text:`\n  useUiTranslation(${JSON.stringify(namespace)});`});
      }else {
        hooks.push({start:body.getStart(ast),end:body.end,text:`{ useUiTranslation(${JSON.stringify(namespace)}); return (${body.getText(ast)}); }`});
        return;
      }
    }
    ts.forEachChild(node,visit);
  }
  ts.forEachChild(ast,visit);
  code=applyEdits(code,hooks);
  const requiredBindings=new Map([['uiI18n','i18n'],['useUiTranslation','useTranslation'],['uiTextValue','toUiText']]);
  for(const statement of sourceAst.statements){
    if(!ts.isImportDeclaration(statement)||!statement.importClause?.namedBindings||!ts.isNamedImports(statement.importClause.namedBindings))continue;
    for(const specifier of statement.importClause.namedBindings.elements){
      const expected=requiredBindings.get(specifier.name.text);
      if(!expected)continue;
      if(statement.importClause.isTypeOnly||specifier.isTypeOnly||(specifier.propertyName??specifier.name).text!==expected)throw new Error(`Conflicting translation binding: ${specifier.name.text}`);
      requiredBindings.delete(specifier.name.text);
    }
  }
  if(requiredBindings.size)code=`import { ${[...requiredBindings].map(([local,imported])=>`${imported} as ${local}`).join(', ')} } from "@/i18n";\n`+code;
  if(mapped.some(message=>message.kind==='group'&&message.params.length)&&!source.includes('import UiText from'))code=`import UiText from "@/components/i18n/LocalizedText";\n`+code;
  return {code,changes:edits.length};
}
