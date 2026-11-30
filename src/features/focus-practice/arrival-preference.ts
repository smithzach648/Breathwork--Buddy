import { arrivalModes, type ArrivalMode } from '../../audio/acoustic/r21/authored/revised';

const key = 'breathward.authored-arrival/1';
export function readArrivalPreference(storage: Storage): ArrivalMode | undefined {
    const value=storage.getItem(key) as ArrivalMode | null;
    return value && arrivalModes.includes(value) ? value : undefined;
}
export function writeArrivalPreference(storage:Storage,value?:ArrivalMode) {
    if (value) storage.setItem(key,value); else storage.removeItem(key);
}
