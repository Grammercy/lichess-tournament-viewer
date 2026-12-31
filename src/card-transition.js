import {core,readText} from './blood.js';


function heightWithoutPlaceholder(node,card){
  const visibility=card.style.contentVisibility;
  card.style.contentVisibility='visible';
  const {height}=node.getBoundingClientRect();
  card.style.contentVisibility=visibility;
  return height;
}

export function flipGameSlot(node,{delay=0,getCard,onComplete,clearing=false,entering=false}) {
  if(document.hidden||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return null;
  const card=node.querySelector('.game-card'),bounds=node.getBoundingClientRect();
  if(!card||!bounds.width||!bounds.height||bounds.bottom<=0||bounds.top>=window.innerHeight||bounds.right<=0||bounds.left>=window.innerWidth)return null;
  const height=heightWithoutPlaceholder(node,card);

  const scene=document.createElement('div');
  scene.className='game-slot-scene';
  scene.setAttribute('aria-hidden','true');
  scene.inert=true;
  const turner=document.createElement('div');
  turner.className='game-slot-turner';
  let front=card,incoming=null,finished=false;
  front.classList.add('game-slot-front');
  turner.append(front);
  scene.append(turner);
  node.append(scene);

  const wasInert=node.inert;
  node.inert=true;
  node.style.height=`${height}px`;
  node.classList.add('game-slot-changing');
  const timing=JSON.parse(readText((ptr,len)=>core.viewer_flip(delay,entering,ptr,len),256));
  const turn=turner.animate([
    {transform:`rotateY(${timing.from}deg)`},
    {transform:`rotateY(${timing.to}deg)`}
  ],{duration:timing.turn,delay:timing.turnDelay,easing:'cubic-bezier(.4,0,.2,1)',fill:'both'});
  const animations=[turn];
  let completion=turn;
  if(clearing||entering){
    const back=document.createElement('div');
    back.className='game-slot-back';
    const background=document.createElement('div');
    background.className='game-slot-backdrop';
    const logo=document.createElement('img');
    logo.src='./lichess.svg';
    logo.alt='';
    logo.width=100;
    logo.height=100;
    back.append(background,logo);
    turner.append(back);
    const backgroundFade=background.animate([{opacity:entering?0:1},{opacity:entering?1:0}],{
      duration:timing.backdrop,delay:timing.backdropDelay,fill:'both'
    });
    const logoFade=logo.animate([{opacity:entering?0:1},{opacity:entering?1:0}],{
      duration:timing.logo,delay:timing.logoDelay,fill:'both'
    });
    animations.push(backgroundFade,logoFade);
    if(clearing)completion=logoFade;
  }
  const updateCard=()=>{
    const next=getCard();
    if(finished||clearing||!next||front===next||incoming===next)return;
    if(entering){
      next.classList.add('game-slot-front');
      front.replaceWith(next);
      front.classList.remove('game-slot-front');
      front=next;
      return;
    }
    next.classList.add('game-slot-replacement');
    if(incoming){incoming.replaceWith(next);incoming.classList.remove('game-slot-replacement');}
    else turner.append(next);
    incoming=next;
  };
  updateCard();
  const cleanup=()=>{
    if(finished)return;
    finished=true;
    for(const animation of animations)animation.cancel();
    const next=getCard();
    front.classList.remove('game-slot-front');
    incoming?.classList.remove('game-slot-replacement');
    node.replaceChildren(...(next?[next]:[]));
    node.classList.remove('game-slot-changing');
    node.style.height='';
    node.inert=wasInert;
  };
  completion.finished.then(()=>{cleanup();onComplete();},()=>{});
  return {cancel:cleanup,updateCard};
}
