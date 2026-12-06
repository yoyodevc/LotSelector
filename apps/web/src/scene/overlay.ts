// Things drawn on top of the finished frame, after post processing, so they stay pin sharp and keep their
// true colours: lot numbers. Without post processing the group simply sits in the scene like anything else.
import * as THREE from "three";

export const OVERLAY = new THREE.Group();
OVERLAY.name = "overlay";
