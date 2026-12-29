export const winterSignupText = `📰 Please add your name, including pre-paid players, to confirm your availability. Others can also sign up to fill available spots. The final list will be shared based on player priority.

*Date:* Sunday, January 3, 2027
*Time:* 6 AM – 7 AM
*Max:* 16 Players
*Format:* 8v8 – 2 Teams
*Drop-in:* $10
*Interac:* jahirhstu2@gmail.com

*Here are the boys*
1. Rocky
2. Jahir
3. Jahid
4. Hazim
5. Ahnaf
6. Rony
7. ⁠Romi
8. Morshadul
9. ⁠Rafi
10. ⁠Ahmed

*Waitlist (those who did not sign up for the season)*
1. ⁠Anser
2. ⁠Efat
3. ⁠ sakib
4. Osamah
5. ⁠Rony Khan
6. ⁠Rubayet
7. Arif
8. Shaiful

*Address:*
Bell Sensplex
1565 Maple Grove Rd, Stittsville
*Check status:* https://ou-soccer-manager.vercel.app/
*Note:* Headcount opens every Monday at 9 PM!
*Team building:* Thursday night (InshaAllah)`;
export const winterNames = ['Rocky','Jahir','Jahid','Hazim','Ahnaf','Rony','Romi','Morshadul','Rafi','Ahmed','Anser','Efat','Sakib','Osamah','Rony Khan','Rubayet','Arif','Shaiful'];
export const winterPlayers = winterNames.map((display_name,index) => ({id:`player-${index}`,display_name}));
export const winterSelections = Object.fromEntries(winterPlayers.map(player => [player.display_name,player.id]));
export const winterSignups = winterPlayers.slice(0,10).map(player => ({id:`member-${player.id}`,player_id:player.id,season_id:'winter',effective_from:'2027-01-03',cancelled_on:null}));
