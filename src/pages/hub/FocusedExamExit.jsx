import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

export function useFocusedExam() {
  const [examToken,setExamToken] = useState(null);
  const examOpen=examToken!==null;
  const markerSeen=useRef(false);
  const [quitPrompt,setQuitPrompt] = useState(false);
  const [examRevision,setExamRevision] = useState(0);
  const location=useLocation();
  const navigate=useNavigate();
  const examListURL=location.pathname+location.search;
  const examMarker=examOpen && location.state?.aryaChapterExam === examToken;
  useEffect(()=>{
    if(!examOpen){markerSeen.current=false;return;}
    if(examMarker){markerSeen.current=true;return;}
    if(markerSeen.current){
      setQuitPrompt(true);
      navigate(examListURL,{state:{...location.state,aryaChapterExam:examToken}});
    }
  },[examOpen,examMarker,examToken,examListURL,location.state,navigate]);
  function openExam() {
    if(examOpen) return;
    const token=Date.now().toString(36)+Math.random().toString(36).slice(2);
    markerSeen.current=false;setExamToken(token);
    navigate(examListURL,{state:{...location.state,aryaChapterExam:token}});
  }
  function quitExam() {
    setQuitPrompt(false); setExamToken(null); setExamRevision(n=>n+1);
    if(examMarker) navigate(-1);
  }
  return {examOpen,examRevision,quitPrompt,openExam,quitExam,requestQuit:()=>setQuitPrompt(true),continueExam:()=>setQuitPrompt(false)};
}
export function QuitTestDialog({flow}) {
  if(!flow.quitPrompt) return null;
  return <div className="test-quit-overlay"><section role="dialog" aria-modal="true" aria-labelledby="quit-test-title" className="ap-card ap-panel ap-stack test-quit-dialog">
    <h2 id="quit-test-title">Quit test?</h2><p>If you leave an unfinished test, your current attempt will be lost. Do you want to leave?</p>
    <div className="ap-row ap-row--wrap"><button type="button" className="ap-btn ap-btn--primary" onClick={flow.continueExam} autoFocus>Continue test</button><button type="button" className="ap-btn test-quit-button" onClick={flow.quitExam}>Quit test</button></div>
  </section></div>;
}
