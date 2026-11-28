# Physical iPhone development

These steps expose the development web proxy to your local network.
The API server keeps its localhost listener.

1. Stop any existing `npm run dev` process.
2. Open a terminal at the repository root.
3. Start the API server.

   ```sh
   node --env-file-if-exists=.dev.vars --import tsx scripts/local-server.ts
   ```

4. Open another terminal at the repository root.
5. Find your Mac's local hostname.

   ```sh
   scutil --get LocalHostName
   ```

6. Start Vite with that hostname explicitly allowed.

   ```sh
   device_host="$(scutil --get LocalHostName).local"
   __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS="$device_host" npx vite --host 0.0.0.0
   ```

7. Connect your iPhone and Mac to the same network.
8. Open `apps/ios/FirstPrinciples.xcodeproj` in Xcode.
9. Choose your signing team and a unique bundle identifier.
10. Select your iPhone and run the app.
11. Build your address using the name from step 5: `http://<Mac-hostname>.local:5173`.
12. Open Settings and enter that address.
13. Allow local network access when iOS asks.
14. Allow incoming connections if your Mac's firewall asks.

Use your deployed HTTPS address when local network discovery fails.
The API proxy keeps browser and native requests on the same server origin.
The app permits local HTTP addresses and rejects remote HTTP addresses.
