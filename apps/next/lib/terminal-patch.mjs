// Stage-only adapter for Roam 1.11.0. The worker persists the random sj- ID
// before dispatch. Only start creates anything; status/stop NEVER call open.
// The supervisor owns the row, PTY, UI, restart adoption and archive cleanup.
export function patchTerminals(patch) {
  const mark = "export const TERMINAL_SWITCHES ="
  for (const path of [
    "plugins/terminals/contract.ts",
    "dist/plugins/terminals/contract.js",
  ]) {
    patch(path, [
      [
        mark,
        `import { FolderPath, Server, SessionId, method, opt, oneOf } from "@earendil-works/pi-roam/v1";
import {MachineId} from "@earendil-works/pi-roam/v1/environments";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
export const SMITH_JOB_TERMINALS = terminalsPlugin.remote("smith-jobs", {
 version:1, params:{session: SessionId,conversation:ConversationKey, terminal:str({pattern:"^sj-[0-9a-f-]{36}$"}),machine:MachineId,folder:FolderPath},
 hostAddress:()=>Server(), admission:obj({}), state:{}, methods:{
 start:method(obj({command:str({min:1,max:16384,pattern:"[^\\\\s]"})})),
 status:method(obj({}),obj({kind:oneOf("running","ended","gone"),output:str(),exitCode:opt(int())})),
 stop:method(obj({}))}
});
${mark}`,
      ],
    ])
  }
  const serve =
    "export function serveTerminalTools(host: FacetHost<PiRoamPrincipal>): void {"
  patch("plugins/terminals/tools-object.ts", [
    [
      serve,
      `import { type ThingId, withTicks } from "@earendil-works/pi-roam/v1";
import { SMITH_JOB_TERMINALS, type TerminalId, TerminalToolsKind } from "./contract.ts";
${serve}
 host.serve(SMITH_JOB_TERMINALS, ({session,conversation,terminal:id,machine,folder},_p,_a,self)=>{
   const terminal=id as TerminalId;
   const location={machine,folder};
   const things=self.get(Things,{}), running=self.registry(RunningTerminalsRegistry);
   const agents={kind:"agent",session} as const;
   const given=givesTo(self,session,agents);
   const nearest=()=>Object.entries(given.value).filter(([,a])=>a.kind===TerminalToolsKind.name)
     .sort(([a,x],[b,y])=>y.depth-x.depth||(a<b?-1:a>b?1:0)).at(-1)?.[0];
   const check=async (ctx:Ctx<PiRoamPrincipal>,op:"open"|"read"|"close")=>{
     const thing=nearest();
     if(!thing)throw notWorkedOn();
     const ref=await ctx.get(TerminalToolsKind.contract,{workspace:session,thing:thing as ThingId});
     try {
       await checkUse(things,session,location.machine,agents,ctx);
       if(op==="open"){
         const here=await sessionLocations(session,ctx);
         if(here.main!==conversation||here.session?.machine!==location.machine||here.session.folder!==location.folder)throw notWorkedOn();
       }
       const use=ref.state.value.kind==="live"?withTicks(ref,"use"):undefined;
       if(!use||nearest()!==thing||(op==="open"?["open","read","close"] as const:[op]).some(s=>use.disabled.value.includes(s)))throw notWorkedOn();
     }finally{ref.release();}
     ctx.abortSignal?.throwIfAborted();
     return liveHost(running.value);
   };
   const find=(host:TerminalHost)=>{
     const t=host.find(session,terminal);
     if(t && (t.row.location.machine!==location.machine || t.row.location.folder!==location.folder || t.row.opener.kind!=="agent")) throw notWorkedOn();
     return t;
   };
   return {
     start:async ({command},ctx)=>{
       if(command.includes("\\0")||!command.trim())throw notWorkedOn();
       const host=await check(ctx,"open");
       await host.once(session,terminal,async()=>{
         if(host.ofSession(session).filter(t=>t.row.opener.kind==="agent"&&!t.ended).length>=MAX_AGENT_TERMINALS)throw tooMany();
         if(host.held(terminal))throw notWorkedOn();
         await host.open({session,location,name:"Smith job "+terminal.slice(-8),opener:agents,...TOOL_SIZE,scheme:DARK,
           cut:ctx.abortSignal,smithJob:{terminal,command,check:async()=>{if(await check(ctx,"open")!==host)throw notWorkedOn();}}});
         return {kind:"opened",terminal};
       });return null;
     },
     status:async (_,ctx)=>{
       const t=find(await check(ctx,"read"));
       if(!t)return {kind:"gone",output:""};
       const output=plainText(new TextDecoder().decode(t.ring.since(t.ring.end-8192).bytes)).slice(-1024);
       const run=t.row.run;
       return {kind:run.kind,output,...(run.kind==="ended"&&run.exitCode!==null?{exitCode:run.exitCode}:{})};
     },
     stop:async (_,ctx)=>{
       const host=await check(ctx,"close"),t=find(host);
       if(!t)throw noWindow(terminal);
       await host.close(t);return null;
     }
   };
 },{admit:admitOwnWorker});`,
    ],
  ])
  const cut = "readonly cut?: AbortSignal;"
  const open = "remote = await terminals.open({"
  patch("plugins/terminals/host.ts", [
    [
      cut,
      `${cut}\n readonly smithJob?: {terminal:TerminalId;command:string;check:()=>Promise<void>};`,
    ],
    [
      "const terminal = uuidv7() as TerminalId;",
      "const terminal = opening.smithJob?.terminal ?? (uuidv7() as TerminalId);",
    ],
    [
      open,
      `const job=opening.smithJob;
      if(job){
        if(at.platform!=="posix" || placed.value!==opening.location.folder) throw new Error("Unsupported job environment");
        await job.check();
        if(running.closed || this.#stopped) throw noTerminal(session,terminal);
      }
      ${open}
        ...(job?{argv:["/bin/sh","-c",job.command]}:{}),`,
    ],
  ])
}
