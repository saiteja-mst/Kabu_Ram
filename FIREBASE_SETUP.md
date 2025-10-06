# Firebase Setup Guide for Kabu Card Game

## The Issue

If you're seeing "Failed to join game" or "Permission denied" errors, it's likely because your Firebase Firestore security rules are blocking access.

## Required Firebase Security Rules

You need to configure your Firebase Firestore security rules to allow read and write access. Here's how:

### Step 1: Go to Firebase Console

1. Visit [Firebase Console](https://console.firebase.google.com)
2. Select your project: `kabu-c3f2f`
3. Click on **Firestore Database** in the left sidebar
4. Click on the **Rules** tab

### Step 2: Update Security Rules

Replace your current rules with these:

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    // Allow read/write access to kabu_games collection
    match /artifacts/kabu-game-app/public/data/kabu_games/{gameId} {
      allow read: if true;
      allow write: if true;
      allow create: if true;
      allow update: if true;
      allow delete: if request.auth != null;
    }

    // Default deny all other access
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

### Step 3: Configure Realtime Database Rules

1. Click on **Realtime Database** in the left sidebar
2. Click on the **Rules** tab
3. Replace with these rules:

```json
{
  "rules": {
    "artifacts": {
      "kabu-game-app": {
        "public": {
          "data": {
            "status": {
              "$uid": {
                ".read": true,
                ".write": "$uid === auth.uid"
              }
            }
          }
        }
      }
    }
  }
}
```

### Step 4: Publish the Rules

Click the **Publish** button to save your changes.

## Testing

After updating the rules:

1. Refresh your game page
2. Try creating a new game
3. Try joining the game with another browser/device
4. Check the browser console (F12) for any error messages

## Production Security (Optional)

For production use, you should restrict these rules to only authenticated users:

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /artifacts/kabu-game-app/public/data/kabu_games/{gameId} {
      allow read: if request.auth != null;
      allow create: if request.auth != null;
      allow update: if request.auth != null;
      allow delete: if request.auth != null &&
                       resource.data.hostId == request.auth.uid;
    }
  }
}
```

## Troubleshooting

If you still have issues:

1. Open browser console (Press F12)
2. Look for error messages when creating/joining games
3. Check Firebase Console > Firestore Database > Usage tab to see if requests are being blocked
4. Verify your Firebase config in `index.html` matches your project settings

## Support

If you continue to experience issues, check:
- Firebase project is active and not over quota
- Internet connection is stable
- Browser allows third-party cookies (required for Firebase Auth)
