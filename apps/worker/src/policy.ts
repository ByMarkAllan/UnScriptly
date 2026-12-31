import {Project,ScriptKind,ts} from "ts-morph";
export const allowedImports=new Set(["react","react/jsx-runtime","react/jsx-dev-runtime","lucide-react","framer-motion"]);
export function validateImports(source:string){
 const sf=new Project({useInMemoryFileSystem:true}).createSourceFile("Component.tsx",source,{scriptKind:ScriptKind.TSX}).compilerNode;
 const dependencies=new Set<string>();
 const check=(v:ts.Expression|undefined)=>{if(!v||!ts.isStringLiteral(v)||!allowedImports.has(v.text))throw new Error("IMPORT_DENIED");dependencies.add(v.text)};
 const visit=(n:ts.Node)=>{
  if(ts.isImportDeclaration(n)||ts.isExportDeclaration(n)&&n.moduleSpecifier)check(n.moduleSpecifier);
  if(ts.isImportEqualsDeclaration(n)||ts.isImportTypeNode(n)||ts.isCallExpression(n)&&(n.expression.kind===ts.SyntaxKind.ImportKeyword||ts.isIdentifier(n.expression)&&n.expression.text==="require"))throw new Error("IMPORT_DENIED");
  ts.forEachChild(n,visit);
 };visit(sf);return [...dependencies].sort();
}
