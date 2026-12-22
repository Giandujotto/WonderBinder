import { Alert, Platform } from 'react-native';

// React Native's Alert does nothing on the web, so there the browser's own dialogs stand in.

/** Shows a message; `onClose` runs once it is dismissed. */
export function notify(title: string, message: string, onClose?: () => void) {
  if (Platform.OS === 'web') {
    window.alert(`${title}\n\n${message}`);
    onClose?.();
    return;
  }
  Alert.alert(title, message, [{ text: 'OK', onPress: onClose }], { onDismiss: onClose });
}

/** Explains something and offers one thing to do about it, e.g. opening the settings. */
export function offerAction(title: string, message: string, actionLabel: string, onAction: () => void) {
  if (Platform.OS === 'web') {
    if (window.confirm(`${title}\n\n${message}`)) onAction();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Non ora', style: 'cancel' },
    { text: actionLabel, onPress: onAction },
  ]);
}

/** Asks before a destructive action; `onConfirm` runs only on yes. */
export function confirmAction(title: string, message: string, confirmLabel: string, onConfirm: () => void | Promise<void>) {
  if (Platform.OS === 'web') {
    if (window.confirm(`${title}\n\n${message}`)) void onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Annulla', style: 'cancel' },
    { text: confirmLabel, style: 'destructive', onPress: () => void onConfirm() },
  ]);
}
