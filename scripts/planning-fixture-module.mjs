import { readFileSync } from 'node:fs';
import { Module } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export function loadFixtureModule(url, imports) {
  const file=fileURLToPath(url);
  const mod=new Module(file);
  mod.require=id=>{if (!(id in imports)) throw Error('Missing fixture dependency: '+id); return imports[id];};
  mod._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,file);
  return mod.exports;
}
export function attachReferenceField(imports) {
  imports['@/lib/planowanie-zapotrzebowania/referenceField']=loadFixtureModule(new URL('../src/lib/planowanie-zapotrzebowania/referenceField.ts',import.meta.url),imports);
}
