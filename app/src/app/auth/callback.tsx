import { router } from 'expo-router';
import { useEffect } from 'react';

/**
 * Landing route for paume://auth/callback. The browser sheet normally catches
 * the Google redirect itself; if the system also opens the link (seen on some
 * Android browsers), this screen just steps out of the way. It never reads or
 * acts on the URL: the sign-in screen swaps the code for a session.
 */
export default function AuthCallback() {
  useEffect(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, []);
  return null;
}
