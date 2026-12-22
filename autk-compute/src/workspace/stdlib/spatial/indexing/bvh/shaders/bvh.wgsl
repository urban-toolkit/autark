// Preorder nodes. A failed box test jumps to the first node beyond the subtree.
// The high four bits hold the leaf size. Internal nodes have no items.
struct Node { lo:vec3f, skip:u32, hi:vec3f, leaf:u32 }
fn firstItem(node:Node)->u32{return node.leaf & 0x0fffffffu;}
fn itemCount(node:Node)->u32{return node.leaf>>28u;}
