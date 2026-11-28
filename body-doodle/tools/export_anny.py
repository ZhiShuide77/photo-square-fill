"""Export Anny full bodies (head/eyes/tongue kept) for the web app.

Outputs
  assets/bodies/anny-f.geo / anny-m.geo  BDY2 pos/uv/index, split by (vertex, UV)
  assets/bodies/anny-f-skin.bin / ...    ASKN top-4 bone weights
  assets/bodies/anny-meta.json           labels / bone rest data

Anny is Z-up, Y-forward. Three.js is Y-up, Z-forward. We remap:
  three.x = anny.x
  three.y = anny.z - min_z          (feet on ground)
  three.z = -anny.y                 (face toward +Z)
"""
import json
import os
import struct

import numpy as np
import torch
import anny

OUT_DIR = os.path.join('assets', 'bodies')
os.makedirs(OUT_DIR, exist_ok=True)

BASE_PHENOTYPE = {
    'age': 0.5,
    'muscle': 0.5,
    'weight': 0.5,
    'height': 0.5,
    'proportions': 0.5,
}

model = anny.Anny(local_changes='all')
pose = torch.eye(4)[None, None].repeat(1, model.bone_count, 1, 1)
faces = model.faces.detach().cpu().numpy().astype(np.int64)
tex = model.texture_coordinates.detach().cpu().numpy().astype(np.float64)
ftex = model.face_texture_coordinate_indices.detach().cpu().numpy().astype(np.int64)
w_all = model.dense_vertex_bone_weights.detach().cpu().numpy().astype(np.float64)


def export_variant(tag, gender):
    phenotype = dict(BASE_PHENOTYPE, gender=gender)
    out = model(
        pose_parameters=pose,
        phenotype_kwargs=phenotype,
        local_changes_kwargs={},
    )
    verts = out['rest_vertices'][0].detach().cpu().numpy().astype(np.float64)
    min_z = float(verts[:, 2].min())
    mapped = np.empty_like(verts)
    mapped[:, 0] = verts[:, 0]
    mapped[:, 1] = verts[:, 2] - min_z
    mapped[:, 2] = -verts[:, 1]

    key2idx = {}
    pos_out, uv_out, idx_out, vmap = [], [], [], []
    for fi in range(faces.shape[0]):
        for k in range(3):
            vi, ti = int(faces[fi, k]), int(ftex[fi, k])
            key = (vi, ti)
            j = key2idx.get(key)
            if j is None:
                j = len(pos_out) // 3
                key2idx[key] = j
                p = mapped[vi]
                pos_out.extend((float(p[0]), float(p[1]), float(p[2])))
                uv_out.extend((float(tex[ti, 0]), float(tex[ti, 1])))
                vmap.append(vi)
            idx_out.append(j)

    geo_path = os.path.join(OUT_DIR, 'anny-%s.geo' % tag)
    with open(geo_path, 'wb') as fh:
        fh.write(b'BDY2')
        fh.write(struct.pack('<II', len(pos_out) // 3, len(idx_out)))
        fh.write(struct.pack('<%df' % len(pos_out), *pos_out))
        fh.write(struct.pack('<%df' % len(uv_out), *uv_out))
        fh.write(struct.pack('<%dI' % len(idx_out), *idx_out))

    skin_path = os.path.join(OUT_DIR, 'anny-%s-skin.bin' % tag)
    with open(skin_path, 'wb') as fh:
        fh.write(b'ASKN')
        fh.write(struct.pack('<II', len(vmap), model.bone_count))
        for vi in vmap:
            row = w_all[vi]
            top = np.argsort(-row)[:4]
            weights = row[top]
            s = float(weights.sum())
            weights = weights / s if s > 0 else np.zeros(4, dtype=np.float64)
            fh.write(struct.pack('<4H4f',
                                 int(top[0]), int(top[1]), int(top[2]), int(top[3]),
                                 float(weights[0]), float(weights[1]),
                                 float(weights[2]), float(weights[3])))

    print(tag, geo_path, 'verts', len(pos_out) // 3, 'tris', len(idx_out) // 3,
          'bounds', np.round(mapped.min(0), 3), np.round(mapped.max(0), 3))
    return phenotype, mapped, out


phenotype, mapped, out = export_variant('f', 1.0)
export_variant('m', 0.0)

# Keep the original filename as an alias for the bake script.
with open(os.path.join(OUT_DIR, 'anny-f.geo'), 'rb') as src, \
        open(os.path.join(OUT_DIR, 'anny-full.geo'), 'wb') as dst:
    dst.write(src.read())

rest_heads = out['rest_bone_heads'][0].detach().cpu().numpy()
meta = {
    'source': 'Anny 0.6.2 / MakeHuman assets, Apache 2.0 + CC0',
    'phenotype': phenotype,
    'transform': 'three=(anny.x, anny.z-min_z, -anny.y)',
    'verts': int(mapped.shape[0]),
    'tris': int(faces.shape[0]),
    'bones': int(model.bone_count),
    'bone_labels': list(model.bone_labels),
    'bone_parents': [int(x) for x in model.bone_parents],
    'bone_heads': [[float(v) for v in (p[0], p[2] - float(out['rest_vertices'][0][:, 2].min()), -p[1])]
                   for p in rest_heads],
    'phenotype_labels': list(model.phenotype_labels),
    'local_change_labels': list(model.local_change_labels),
    'blendshape_labels': list(model.blendshape_labels),
}
with open(os.path.join(OUT_DIR, 'anny-meta.json'), 'w', encoding='utf-8') as fh:
    json.dump(meta, fh, ensure_ascii=False, indent=2)
print('meta written')
