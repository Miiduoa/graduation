export function useAuth(){return {user:{uid:'fixture-student'},loading:false,error:null};}
export const useOptionalAuth = useAuth;
export function getAuth(){return {currentUser:window.__fixtureOwner===null?null:{uid:window.__fixtureOwner}};}