
import React from 'react';
import { createRoot } from 'react-dom/client';
import { CreditTranscriptReview } from '../src/components/academic/CreditTranscriptReview';
import { creditPlanStorageKey, emptyCreditPlan } from '../src/lib/creditPlanner';
import '../src/app/globals.css';
const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = params.get('theme') || 'light';
window.__fixtureOwner = 'fixture-student';
const plan = {...emptyCreditPlan(),recognized:'3',target:'128',courses:[{id:'future-db',name:'資料庫系統',credits:3,term:1,category:'required',status:'registered'}]};
window.__fixtureKey = creditPlanStorageKey('fixture-student','pu');
localStorage.clear(); localStorage.setItem(window.__fixtureKey,JSON.stringify(plan));
const grade = (id,name,semester,credits,score,type) => ({id,courseName:name,courseNameEn:'',class:'',semester,credits,score,courseType:type});
const rows = params.get('case') === 'empty' ? [] : [
 grade('one','資料庫系統','1141',3,85,'系必修'),
 grade('two','資訊倫理與數位公民：人工智慧應用的責任、隱私與社會影響','1142',2.5,'通過','通識'),
 grade('three','統計學','1131',3,50,'必修'),grade('four','統計學','1141',3,80,'必修'),
 grade('five','尚未評分的課程','1151',3,'','選修')
];
const snapshot={ownerUid:'fixture-student',schoolId:'pu',fetchedAt:new Date().toISOString(),records:{grades:rows,semesters:['1131','1141','1142','1151'],allSemesters:[],summary:{}}};
createRoot(document.getElementById('root')).render(<CreditTranscriptReview snapshot={snapshot}/>);
window.__fixtureReady=true; window.__fixtureToken=location.search;
