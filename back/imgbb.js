/**
 * Utility to upload image files to ImgBB via their API.
 */
async function uploadToImgBB(fileBuffer, originalName) {
    const apiKey = process.env.IMGBB_API_KEY;

    if (!apiKey) {
        console.warn('⚠️ IMGBB_API_KEY is missing from environment variables. Falling back to mock URL.');
        // Return a fallback/mock data-uri or simple placeholder if no API key is set
        const base64Data = fileBuffer.toString('base64');
        return `data:image/png;base64,${base64Data}`;
    }

    try {
        const base64Image = fileBuffer.toString('base64');
        const formData = new URLSearchParams();
        formData.append('image', base64Image);

        const response = await fetch(`https://api.imgbb.com/1/upload?key=${apiKey}`, {
            method: 'POST',
            body: formData,
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded'
            }
        });

        const result = await response.json();

        if (response.ok && result.success) {
            return result.data.url;
        } else {
            console.error('ImgBB Upload Error response:', result);
            throw new Error(result.error?.message || 'ImgBB upload failed');
        }
    } catch (error) {
        console.error('❌ Error uploading to ImgBB:', error);
        throw error;
    }
}

module.exports = {
    uploadToImgBB
};
