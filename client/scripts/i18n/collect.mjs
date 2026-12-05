import ts from 'typescript-legacy';

const han = /\p{Script=Han}/u;
const visibleAttributes = new Set(['title','placeholder','aria-label','alt','label','description','helperText','emptyText']);
const contentTags = new Set(['textarea','pre','code','script','style']);
const comparisons = new Set([ts.SyntaxKind.EqualsEqualsToken,ts.SyntaxKind.EqualsEqualsEqualsToken,ts.SyntaxKind.ExclamationEqualsToken,ts.SyntaxKind.ExclamationEqualsEqualsToken]);
const reservedParameters = new Set(['ns','lng','lngs','defaultValue','count','context','keySeparator','nsSeparator','returnObjects','joinArrays','fallbackLng','postProcess','interpolation','replace','ordinal','formatParams']);

function isVisibleAttribute(attribute, ast) {
  const name=attribute.name.getText(ast);
  return visibleAttributes.has(name)||(name==='hint'&&attribute.parent?.parent?.tagName?.getText(ast)==='HandbookField');
}

export function parseSource(source, fileName) {
  return ts.createSourceFile(fileName,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
}

export function componentName(node) {
  if (!ts.isFunctionLike(node) || !node.body) return undefined;
  if (node.name && ts.isIdentifier(node.name)) return /^[A-Z]/.test(node.name.text) ? node.name.text : undefined;
  let parent=node.parent;
  while (parent && (ts.isCallExpression(parent) || ts.isParenthesizedExpression(parent))) parent=parent.parent;
  if (parent && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name) && /^[A-Z]/.test(parent.name.text)) return parent.name.text;
  if (parent && ts.isExportAssignment(parent)) return 'DefaultComponent';
  return undefined;
}

function hasRenderOwner(node) {
  // JSX returned by a render callback is display content too. Naming rules
  // identify hook-safe components, not the full set of UI-producing functions.
  for (let owner=node.parent;owner;owner=owner.parent) if (ts.isFunctionLike(owner)&&owner.body) return true;
  return false;
}

function isContent(node) {
  for (let parent=node;parent;parent=parent.parent) {
    if (!ts.isJsxElement(parent)) continue;
    const tag=parent.openingElement.tagName.getText();
    if (contentTags.has(tag)) return true;
    if (tag==='option' && !parent.openingElement.attributes.properties.some(attribute=>ts.isJsxAttribute(attribute)&&attribute.name.getText()==='value')) return true;
  }
  return false;
}

function decodeEntities(text) {
  return text.replace(/&(?:amp|quot|apos|lt|gt|nbsp|#\d+|#x[\da-f]+);/gi,entity=>{
    const names={'&amp;':'&','&quot;':'"','&apos;':"'",'&lt;':'<','&gt;':'>','&nbsp;':'\u00a0'};
    if (Object.hasOwn(names,entity.toLowerCase())) return names[entity.toLowerCase()];
    const hex=/^&#x/i.test(entity);
    const value=Number.parseInt(entity.slice(hex?3:2,-1),hex?16:10);
    return Number.isFinite(value)&&value>=0&&value<=0x10ffff?String.fromCodePoint(value):entity;
  });
}

function jsxText(text) {
  const lines=text.replace(/\r\n?/g,'\n').split('\n');
  let last=lines.length-1;
  while(last>=0&&!/[^ \t]/.test(lines[last]))last--;
  let result='';
  for(let index=0;index<lines.length;index++){
    let line=lines[index].replaceAll('\t',' ');
    if(index>0)line=line.replace(/^ +/,'');
    if(index<lines.length-1)line=line.replace(/ +$/,'');
    if(line){result+=line;if(index!==last)result+=' ';}
  }
  return decodeEntities(result);
}

function isGuard(node, boundary) {
  for(let current=node;current&&current!==boundary;current=current.parent){
    const parent=current.parent;
    if(parent&&ts.isBinaryExpression(parent)&&comparisons.has(parent.operatorToken.kind))return true;
    if(parent&&ts.isBinaryExpression(parent)&&[ts.SyntaxKind.AmpersandAmpersandToken,ts.SyntaxKind.BarBarToken,ts.SyntaxKind.QuestionQuestionToken].includes(parent.operatorToken.kind)&&current===parent.left)return true;
    if(parent&&ts.isConditionalExpression(parent)&&current===parent.condition)return true;
    // A literal passed to a computation or stored in a data structure is not
    // proven display text, even when the eventual result is rendered in JSX.
    if(parent&&(ts.isCallExpression(parent)||ts.isNewExpression(parent)||ts.isTaggedTemplateExpression(parent)||ts.isPropertyAssignment(parent)||ts.isVariableDeclaration(parent)||ts.isArrayLiteralExpression(parent)||ts.isElementAccessExpression(parent)))return true;
    if(parent&&(ts.isIfStatement(parent)||ts.isWhileStatement(parent)||ts.isDoStatement(parent)||ts.isForStatement(parent)||ts.isSwitchStatement(parent)||ts.isCaseClause(parent)))return true;
  }
  return false;
}

function expressionBoundary(node) {
  for(let parent=node.parent;parent;parent=parent.parent)if(ts.isJsxExpression(parent))return parent;
  return undefined;
}

function hasJsx(node) {
  if(ts.isJsxElement(node)||ts.isJsxSelfClosingElement(node)||ts.isJsxFragment(node))return true;
  return ts.forEachChild(node,hasJsx)===true;
}

function parameterName(expression, index, used) {
  let name=ts.isIdentifier(expression)?expression.text:ts.isPropertyAccessExpression(expression)?expression.name.text:`value${index+1}`;
  if(!/^[A-Za-z][A-Za-z0-9_]*$/.test(name))name=`value${index+1}`;
  if(reservedParameters.has(name))name='value'+name[0].toUpperCase()+name.slice(1);
  if(used.has(name))name+=index+1;
  used.add(name);
  return name;
}

export function collectUiMessages(source,fileName='Component.tsx') {
  const ast=parseSource(source,fileName);
  const messages=[];
  const add=(node,text,kind,params=[],start=node.getStart(ast),end=node.end,expressions=[])=>{
    if(!text.trim()||!han.test(text))return;
    messages.push({text:text.trim(),prefix:text.match(/^\s*/u)[0],suffix:text.match(/\s*$/u)[0],kind,params,expressions,start,end,line:ast.getLineAndCharacterOfPosition(start).line+1,context:node.parent?.getText(ast).slice(0,240)??''});
  };
  function visit(node){
    if(isContent(node)||!hasRenderOwner(node)){
      ts.forEachChild(node,visit);
      return;
    }
    if(ts.isJsxElement(node)&&node.children.length>0&&node.children.some(child=>ts.isJsxText(child)&&han.test(child.text))&&node.children.every(child=>ts.isJsxText(child)||(ts.isJsxExpression(child)&&child.expression&&!hasJsx(child.expression)))){
      let text='';const params=[];const used=new Set();const expressions=[];
      for(const child of node.children){
        if(ts.isJsxText(child))text+=jsxText(child.text);
        else {const name=parameterName(child.expression,params.length,used);text+='{{'+name+'}}';params.push({name,expression:child.expression.getText(ast)});expressions.push({name,start:child.expression.getStart(ast),end:child.expression.end});}
      }
      add(node,text,'group',params,node.openingElement.end,node.closingElement.getStart(ast),expressions);
      for(const attribute of node.openingElement.attributes.properties)visit(attribute);
      for(const child of node.children)if(ts.isJsxExpression(child)&&child.expression)visit(child.expression);
      return;
    }
    if(ts.isJsxText(node)){
      add(node,jsxText(node.text),'text');
      return;
    }
    if(ts.isStringLiteral(node)||ts.isNoSubstitutionTemplateLiteral(node)){
      if(ts.isJsxAttribute(node.parent)){
        if(isVisibleAttribute(node.parent,ast))add(node,decodeEntities(node.text),'attribute');
      }else {
        const boundary=expressionBoundary(node);
        if(boundary&&!isGuard(node,boundary)&&(!ts.isJsxAttribute(boundary.parent)||isVisibleAttribute(boundary.parent,ast)))add(node,node.text,'literal');
      }
      return;
    }
    if(ts.isTemplateExpression(node)){
      const boundary=expressionBoundary(node);
      if(boundary&&!isGuard(node,boundary)&&(!ts.isJsxAttribute(boundary.parent)||isVisibleAttribute(boundary.parent,ast))&&node.templateSpans.every(span=>!hasJsx(span.expression))){
        let text=node.head.text;const params=[];const used=new Set();const expressions=[];
        for(const span of node.templateSpans){const name=parameterName(span.expression,params.length,used);text+='{{'+name+'}}'+span.literal.text;params.push({name,expression:span.expression.getText(ast)});expressions.push({name,start:span.expression.getStart(ast),end:span.expression.end});}
        add(node,text,'literal',params,node.getStart(ast),node.end,expressions);
        for(const span of node.templateSpans)visit(span.expression);
        return;
      }
    }
    ts.forEachChild(node,visit);
  }
  ts.forEachChild(ast,visit);
  return messages;
}
