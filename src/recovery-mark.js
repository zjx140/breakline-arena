// World signs, radar and interaction prompts use the same visual language.
const pack={name:'补血包',stat:'生命值',color:'#91ff78'}
const vest={name:'护甲补给',stat:'护甲',color:'#70bcff'}
export const recoveryMark=type=>type==='health'?pack:type==='armor'?vest:null

// A filled cross or shield remains readable at the smallest radar size.
export function drawRecoveryMark(c,mark,x,y,r){
  c.save()
  c.translate(x,y)
  c.scale(r,r)
  c.lineJoin='round'
  c.strokeStyle='#061527'
  c.lineWidth=.34
  c.fillStyle=mark.color
  c.beginPath()
  if(mark===pack){
    for(let i=0;i<4;i++){
      c.lineTo(-.36,-.36);c.lineTo(-.36,-1);c.lineTo(.36,-1)
      c.rotate(Math.PI/2)
    }
  }else{
    c.moveTo(0,-1);c.lineTo(.91,-.7);c.lineTo(.79,.36)
    c.lineTo(0,1.07);c.lineTo(-.79,.36);c.lineTo(-.91,-.7)
  }
  c.closePath();c.stroke();c.fill()
  if(mark===vest){
    c.beginPath()
    c.moveTo(-.53,-.25);c.lineTo(0,.16);c.lineTo(.53,-.25)
    c.lineWidth=.25;c.stroke()
  }
  c.restore()
}
