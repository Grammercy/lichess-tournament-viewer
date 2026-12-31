import { core, query } from './blood.js';
import { isTournamentFinished } from './model.js';
import { startStudyAuthorization, completeStudyAuthorization, StudyImportJob, studyChapterLimit } from './study.js';

export function initStudyImport(){
  const $=id=>document.getElementById(id);
  let current=null,selection=null,token=null,job=null,busy=false,error=null,phase='',retryAt=0,retryTimer;
  const controller=new AbortController();
  window.addEventListener('pagehide',()=>{controller.abort();clearTimeout(retryTimer);});

  function render(){
    const total=job?.games?.length??selection?.gameIds?.length??current?.gameIds?.length??current?.gameCount??0;
    const filter=selection?.playerFilter??current?.playerFilter;
    const studyCount=Math.ceil(total/studyChapterLimit);
    const controls=query(core.viewer_dialog,{
      total:total.toLocaleString(),count:studyCount.toLocaleString(),multiple:studyCount>1,
      imported:(job?.imported??0).toLocaleString(),phase,signedIn:Boolean(token),started:Boolean(job),
      busy,blocked:!total||Date.now()<retryAt,uncertain:Boolean(error?.uncertain),
      created:Boolean(job?.studies.some(study=>study.id)),downloaded:Boolean(job?.games),
      tournament:current?.info?.fullName??current?.info?.name??'this tournament',
      filtered:Boolean(filter),exact:Boolean(filter?.player),label:filter?.label??'',
    });
    $('study-import-summary').textContent=controls.summary;
    $('study-limit-note').textContent=controls.limit;
    $('study-import-status').textContent=error?.message??controls.status;
    $('study-import-status').classList.toggle('error',Boolean(error));
    $('study-import-form').setAttribute('aria-busy',String(busy));
    for(const id of ['study-name','study-visibility'])$(id).disabled=controls.locked;
    $('close-study-import').disabled=busy;
    $('study-import-submit').hidden=controls.hideSubmit;
    $('study-import-submit').disabled=controls.disabled;
    $('study-import-submit').textContent=controls.submit;
    $('study-import-progress').hidden=!controls.progress;
    $('study-import-progress').max=total||1;
    $('study-import-progress').value=job?.imported??0;
    $('study-import-results').replaceChildren();
    for(const study of job?.studies??[]){
      if(!study.id)continue;
      const item=document.createElement('li'),link=document.createElement('a'),count=document.createElement('span');
      link.href=`https://lichess.org/study/${study.id}`;link.target='_blank';link.rel='noopener';link.textContent=study.name;
      count.textContent=`${study.imported.toLocaleString()} / ${study.total.toLocaleString()} games`;
      item.append(link,count);$('study-import-results').append(item);
    }
    $('study-check-account').hidden=!error?.uncertain;
  }

  function open(intent,authorizationError){
    if(!current||!isTournamentFinished(current.info))return;
    if(!job){
      selection={gameIds:intent?.gameIds??current.gameIds??null,playerFilter:intent?.playerFilter??current.playerFilter??null,expectedCount:intent?.expectedCount??current.gameCount};
      $('study-name').value=intent?.name??(current.info.fullName??current.info.name??'Tournament games').slice(0,100);
      $('study-visibility').value=intent?.visibility??'unlisted';
    }
    if(authorizationError)error=authorizationError;
    render();$('study-import-dialog').showModal();
  }

  $('import-study').addEventListener('click',()=>open());
  $('close-study-import').addEventListener('click',()=>$('study-import-dialog').close());
  $('study-import-dialog').addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  $('study-import-dialog').addEventListener('click',event=>{if(!busy&&event.target===$('study-import-dialog'))$('study-import-dialog').close();});
  $('study-import-form').addEventListener('submit',async event=>{
    event.preventDefault();if(busy||!current||error?.uncertain||Date.now()<retryAt)return;
    const intent={...selection,tournament:current.tournament,name:$('study-name').value.trim(),visibility:$('study-visibility').value};
    if(!intent.gameIds?.length&&intent.gameIds!==null)return;
    if(intent.name.length<2){$('study-name').setCustomValidity('Enter at least two characters.');$('study-name').reportValidity();return;}
    busy=true;error=null;render();
    try {
      if(!token){
        location.assign(await startStudyAuthorization(intent));
        return;
      }
      job??=new StudyImportJob(intent);
      await job.run(token,controller.signal,progress=>{phase=progress.phase;render();});
    } catch(failure){
      if(controller.signal.aborted)return;
      error=failure;
      if(failure.status===401||failure.status===403){
        token=null;
        if(job?.studies.some(study=>study.id))error={...failure,message:'Lichess authorization expired. Check the studies below before starting another import.',uncertain:true};
      }
      if(failure.retryAfter){retryAt=Date.now()+failure.retryAfter*1000;retryTimer=setTimeout(render,failure.retryAfter*1000+50);}
    } finally {busy=false;render();}
  });
  $('study-name').addEventListener('input',()=>{$('study-name').setCustomValidity('');if(!job?.studies.some(study=>study.id))job=null;});
  $('study-visibility').addEventListener('change',()=>{if(!job?.studies.some(study=>study.id))job=null;});

  return {
    open,
    update(next){
      if(current?.tournament?.id!==next.tournament?.id||current?.tournament?.type!==next.tournament?.type||JSON.stringify(current?.playerFilter??null)!==JSON.stringify(next.playerFilter??null)){
        if(!busy){selection=null;job=null;error=null;phase='';retryAt=0;clearTimeout(retryTimer);$('study-import-dialog').close();}
      }
      current=next;
      const total=next.gameIds?.length??next.gameCount;
      Object.assign($('import-study'),query(core.viewer_study_button,{
        watching:Boolean(next.tournament),pending:Boolean(next.pendingLoad),finished:isTournamentFinished(next.info),
        loading:Boolean(next.loading),complete:Boolean(next.completeExport),empty:!total,
        playing:next.playing>0,filtered:Boolean(next.playerFilter),
      }));
    },
    async restoreAuthorization(){
      const url=location.href,parameters=new URL(url).searchParams;
      if(!parameters.has('code')&&!parameters.has('error'))return null;
      for(const key of ['code','state','error','error_description'])parameters.delete(key);
      history.replaceState(null,'',`${location.pathname}${parameters.size?`?${parameters}`:''}`);
      let intent;
      try {
        const authorization=await completeStudyAuthorization(url,{onIntent:restored=>{intent=restored;}});
        token=authorization.token;
        return {intent};
      } catch(error){return {intent,error};}
    },
  };
}
