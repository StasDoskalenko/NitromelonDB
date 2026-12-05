// What `nitromelondb`'s `nitro/index` module becomes in a NitroUI bundle (see ../bundler.js). On
// React Native, that module creates the HybridObject through react-native-nitro-modules; here it
// comes from this package's Nitro v1 module. Same export, so the library's dispatcher and random id
// generator use it unchanged.
import { Nitromelon } from './Nitromelon.nitro'

export const nitromelon = new Nitromelon()
