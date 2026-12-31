import { core, query } from './blood.js';
import { streamPlayerGames } from './api.js';

export class PairingStream {
  constructor({onGame,onRateLimit,stream=streamPlayerGames,timers=globalThis,now=Date.now}){
    Object.assign(this,{onGame,onRateLimit,stream,timers,now});
    this.users=[];
    this.paused=false;
    this.controller=null;
    this.timer=null;
    this.retryAt=0;
    this.rosterAt=0;
    this.failures=0;
  }
  watch(users){
    const next=query(core.viewer_roster,users.map(user=>String(user??'').toLowerCase()));
    if(next.length===this.users.length&&next.every((user,i)=>user===this.users[i]))return;
    this.users=next;
    this.dispatch('roster');
  }
  pause(paused){
    if(this.paused===paused)return;
    this.paused=paused;
    this.dispatch('pause');
  }
  close(){this.users=[];this.dispatch('close');}
  deferUntil(at){this.dispatch('defer',at);}
  dispatch(kind,limit=0){
    const {action,delay,retryAt,rosterAt,failures}=query(core.viewer_pairings,{
      kind,limit,now:this.now(),count:this.users.length,paused:this.paused,
      connected:Boolean(this.controller),scheduled:this.timer!==null,
      retryAt:this.retryAt,rosterAt:this.rosterAt,failures:this.failures,
    });
    Object.assign(this,{retryAt,rosterAt,failures});
    if(action==='idle')return;
    this.timers.clearTimeout(this.timer);
    this.timer=null;
    if(action==='schedule'){
      this.timer=this.timers.setTimeout(()=>{this.timer=null;this.dispatch('connect');},delay);
      return;
    }
    this.controller?.abort();
    this.controller=null;
    if(action==='open')void this.connect();
  }
  async connect(){
    const controller=this.controller=new AbortController();
    try{
      await this.stream([...this.users],controller.signal,game=>{
        if(this.controller===controller&&!controller.signal.aborted)this.onGame(game);
      },()=>{if(this.controller===controller)this.failures=0;});
    }catch(error){
      if(this.controller!==controller||controller.signal.aborted)return;
      if(error.status===429){
        this.retryAt=this.now()+Math.max(60,error.retryAfter||60)*1000;
        this.onRateLimit?.(this.retryAt);
      }
    }
    if(this.controller!==controller||controller.signal.aborted)return;
    this.controller=null;
    this.dispatch('closed');
  }
}
