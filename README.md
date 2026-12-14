# Co_tuong
Game cờ tướng

## PvP Online setup

PvP uses Firebase Realtime Database and anonymous Firebase Authentication. Before deploying to GitHub Pages:

1. Create a Firebase web app and a Realtime Database, then paste its web configuration into `firebaseConfig` at the top of `js/app.js`.
2. In Firebase Authentication, enable the **Anonymous** sign-in provider.
3. Configure Realtime Database rules to allow authenticated game clients to read rooms and write room data, and index `status` for matchmaking. For a basic prototype, the rules can be:

   ```json
   {
     "rules": {
       "rooms": {
         ".read": "auth != null",
         ".indexOn": ["status"],
         "$roomId": {
           ".write": "auth != null"
         }
       }
     }
   }
   ```

These prototype rules allow any signed-in (including anonymous) client to modify room data. Add stricter validation/authorization rules before using this for a public or competitive service.
