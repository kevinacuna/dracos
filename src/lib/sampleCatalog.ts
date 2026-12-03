import type { CatalogNode, ProductItem } from '../types/dracos';
import {
  generateProductId,
  productTypeFromPath,
  resolveModelAssetFromPath,
} from './productUtils';

export interface CatalogDataset {
  nodes: CatalogNode[];
  products: ProductItem[];
}

export async function buildSampleCatalog(): Promise<CatalogDataset> {
  const now = Date.now();

  const nodes: CatalogNode[] = [
    {
      id: 'sample-cups',
      driveId: 'sample-cups',
      name: 'Cups',
      parentId: null,
      depth: 0,
      path: 'Cups',
      modifiedTime: now,
      childCount: 2,
      productCount: 0,
    },
    {
      id: 'sample-cups-summer',
      driveId: 'sample-cups-summer',
      name: 'Summer',
      parentId: 'sample-cups',
      depth: 1,
      path: 'Cups/Summer',
      modifiedTime: now,
      childCount: 0,
      productCount: 1,
    },
    {
      id: 'sample-cups-uv',
      driveId: 'sample-cups-uv',
      name: 'UV-Test',
      parentId: 'sample-cups',
      depth: 1,
      path: 'Cups/UV-Test',
      modifiedTime: now,
      childCount: 0,
      productCount: 1,
    },
    {
      id: 'sample-shirts',
      driveId: 'sample-shirts',
      name: 'Shirts',
      parentId: null,
      depth: 0,
      path: 'Shirts',
      modifiedTime: now,
      childCount: 1,
      productCount: 0,
    },
    {
      id: 'sample-shirts-corporate',
      driveId: 'sample-shirts-corporate',
      name: 'Corporate',
      parentId: 'sample-shirts',
      depth: 1,
      path: 'Shirts/Corporate',
      modifiedTime: now,
      childCount: 0,
      productCount: 1,
    },
    {
      id: 'sample-pencils',
      driveId: 'sample-pencils',
      name: 'Pencils',
      parentId: null,
      depth: 0,
      path: 'Pencils',
      modifiedTime: now,
      childCount: 1,
      productCount: 0,
    },
    {
      id: 'sample-pencils-school',
      driveId: 'sample-pencils-school',
      name: 'School',
      parentId: 'sample-pencils',
      depth: 1,
      path: 'Pencils/School',
      modifiedTime: now,
      childCount: 0,
      productCount: 1,
    },
  ];

  const rawFiles = [
    {
      driveFileId: 'sample-file-floral',
      name: 'dracos_test_floral.png',
      parentFolderId: 'sample-cups-summer',
      folders: ['Cups', 'Summer'],
      imageUrl: '/sample-assets/Cups/Summer/dracos_test_floral.png',
    },
    {
      driveFileId: 'sample-file-uv',
      name: 'dracos_mug_uv_calibration.png',
      parentFolderId: 'sample-cups-uv',
      folders: ['Cups', 'UV-Test'],
      imageUrl: '/sample-assets/Cups/UV-Test/dracos_mug_uv_calibration.png',
    },
    {
      driveFileId: 'sample-file-logo',
      name: 'dracos_test_logo.png',
      parentFolderId: 'sample-shirts-corporate',
      folders: ['Shirts', 'Corporate'],
      imageUrl: '/sample-assets/Shirts/Corporate/dracos_test_logo.png',
    },
    {
      driveFileId: 'sample-file-stripes',
      name: 'dracos_test_stripes.png',
      parentFolderId: 'sample-pencils-school',
      folders: ['Pencils', 'School'],
      imageUrl: '/sample-assets/Pencils/School/dracos_test_stripes.png',
    },
  ];

  const products: ProductItem[] = await Promise.all(
    rawFiles.map(async (item) => {
      const fullPath = [...item.folders, item.name].join('/');
      const id = await generateProductId(item.folders, item.name);
      return {
        id,
        driveFileId: item.driveFileId,
        name: item.name,
        parentFolderId: item.parentFolderId,
        fullPath,
        mimeType: 'image/png',
        modifiedTime: now,
        imageUrl: item.imageUrl,
        thumbnailUrl: item.imageUrl,
        downloadState: 'CACHED',
        productType: productTypeFromPath(fullPath),
        modelAsset: resolveModelAssetFromPath(fullPath),
        source: 'sample',
      };
    }),
  );

  return { nodes, products };
}
