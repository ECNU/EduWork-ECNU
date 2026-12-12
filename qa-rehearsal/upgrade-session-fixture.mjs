import {createRequire} from 'node:module'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {writeFile,mkdir} from 'node:fs/promises'
const [product,home,workspace,output]=process.argv.slice(2).map(path=>resolve(path))
const require=createRequire(join(product,'d/package.json'))
const load=name=>import(pathToFileURL(require.resolve(name)))
const {Context}=await load('@deepseek-ai/cordis')
const {default:Sessions}=await load('@deepseek-ai/dsh-session')
const jsonlModule=await load('@deepseek-ai/dsh-session-persistence-jsonl'),Jsonl=jsonlModule.default??jsonlModule
const {createUserMessage,createAssistantMessage,AssistantStreamAccumulator}=await load('@deepseek-ai/dsh-llm')
const ctx=new Context(),id='session-upgrade-fixture-'+randomUUID(),title='Synthetic portable upgrade history',text='SYNTHETIC-UPGRADE-HISTORY-0415-BRIDGE: preserve this completed conversation and its workspace file.'
try{
 await ctx.plugin(Sessions);await ctx.plugin(Jsonl,{root:join(home,'sessions'),compression:'zstd'})
 const session=ctx.sessions.create(id,{meta:{cwd:workspace,agentPreset:'standard'}})
 session.append('session/title',{title,messageSeqs:[],source:{kind:'user'}})
 session.append('turn/start',{turn:1});session.append('step/start',{turn:1,step:1})
 session.append('user/message',createUserMessage({source:{kind:'user'},content:[{type:'text',text:'Synthetic upgrade acceptance fixture. No model was called.'}]}),{surfaceOp:'append'})
 const stream=new AssistantStreamAccumulator()
 for(const chunk of [{type:'block-start',index:0,blockType:'text'},{type:'text-delta',index:0,text},{type:'block-end',index:0,block:{type:'text',text}},{type:'finish',reason:{kind:'stop'}}])stream.push({time:Date.now(),chunk})
 session.append('assistant/message',{turn:1,step:1,message:createAssistantMessage({source:{provider:'synthetic-fixture',model:'not-a-model-call'},content:[{type:'text',text}]}),stream:stream.snapshot()},{surfaceOp:'append'})
 session.append('step/end',{turn:1,step:1});session.append('turn/end',{turn:1,reason:{kind:'completed'}})
 const handle=await ctx.sessionPersistence.create(session.header)
 try{await handle.append(session.snapshotEvents());await handle.flush()}finally{await handle.close()}
 await writeFile(output,JSON.stringify({synthetic:true,id,title,text,workspace,eventCount:session.snapshotEvents().length},null,2))
 console.log(JSON.stringify({synthetic:true,id,title,eventCount:session.snapshotEvents().length}))
}finally{await ctx.fiber.dispose()}
