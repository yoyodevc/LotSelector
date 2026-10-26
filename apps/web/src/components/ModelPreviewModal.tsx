import { Suspense, useEffect, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { Bounds, Center, ContactShadows, OrbitControls, useGLTF } from "@react-three/drei";
import { api, type HouseModel } from "../api";
import { useStore } from "../store";

function Model({ url }: { url: string }) {
  const { scene } = useGLTF(url);
  return (
    <Bounds fit clip observe margin={1.3}>
      <Center>
        <primitive object={scene} />
      </Center>
    </Bounds>
  );
}

export function ModelPreviewModal() {
  const id = useStore((s) => s.modalModelId);
  const [model, setModel] = useState<HouseModel | null>(null);

  useEffect(() => {
    setModel(null);
    if (id == null) return;
    api<HouseModel>(`/api/house-models/${id}`).then(setModel).catch(() => {});
  }, [id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && useStore.getState().setModalModel(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (id == null) return null;
  const close = () => useStore.getState().setModalModel(null);

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <button className="close" aria-label="Close" onClick={close}>×</button>
        <h3>{model?.name ?? "Loading…"}</h3>
        {model && <p className="muted">{model.floorAreaSqm} sqm · {model.bedrooms} bd · {model.bathrooms} ba</p>}
        <div className="modal-canvas">
          {model?.glbUrl ? (
            <Canvas camera={{ position: [10, 8, 12], fov: 40 }} dpr={[1, 2]}>
              <color attach="background" args={["#efeee9"]} />
              <hemisphereLight args={["#ffffff", "#8a9a80", 1.1]} />
              <directionalLight position={[8, 12, 6]} intensity={1.6} />
              <Suspense fallback={null}>
                <Model url={model.glbUrl} />
              </Suspense>
              <ContactShadows position={[0, -0.01, 0]} opacity={0.4} scale={30} blur={2.5} />
              <OrbitControls makeDefault autoRotate autoRotateSpeed={1.2} />
            </Canvas>
          ) : (
            <p className="muted center">{model ? "No 3D file uploaded for this model." : "Loading…"}</p>
          )}
        </div>
      </div>
    </div>
  );
}
